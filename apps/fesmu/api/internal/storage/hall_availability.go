package storage

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"dvgmu/api/internal/domain/models"
	rooms "fesmu/contract/facilities/service"
	pb "fesmu/contract/fesmu/service/v1"
	"gorm.io/gorm"
)

func roomCalendar(h models.Hall, r *rooms.Room, reserve bool) *pb.HallAvailability {
	a := &pb.HallAvailability{ReservePending: reserve, Days: map[string]*pb.HallFreeDay{}}
	start, end := models.HallDayStart, models.HallDayEnd
	if h.RoomID != "" {
		if !r.GetProfile().GetBookable() {
			return a
		}
		clock := func(m int32) string { return fmt.Sprintf("%02d:%02d", m/60, m%60) }
		if r.OpensAt != nil {
			start = max(start, clock(r.GetOpensAt()))
			end = min(end, clock(r.GetClosesAt()))
		}
		for _, c := range r.Closures {
			a.Closures = append(a.Closures, &pb.HallDateRange{DateFrom: c.DateFrom, DateTo: c.DateTo})
		}
	}
	if start < end {
		a.Hours = &pb.HallWindow{Start: start, End: end}
	}
	return a
}

func available(a *pb.HallAvailability, date string, busy []*pb.HallWindow) []*pb.HallWindow {
	if a.Hours == nil {
		return nil
	}
	for _, c := range a.Closures {
		if c.DateFrom <= date && date <= c.DateTo {
			return nil
		}
	}
	slices.SortFunc(busy, func(x, y *pb.HallWindow) int { return strings.Compare(x.Start, y.Start) })
	cursor, end := a.Hours.Start, a.Hours.End
	var free []*pb.HallWindow
	for _, b := range busy {
		if b.Start >= end {
			break
		}
		if b.Start > cursor {
			free = append(free, &pb.HallWindow{Start: cursor, End: b.Start})
		}
		cursor = max(cursor, b.End)
	}
	if cursor < end {
		free = append(free, &pb.HallWindow{Start: cursor, End: end})
	}
	return free
}

// The same calculation runs under the hall lock for writes. During approval
// only confirmed bookings compete, including when several requests overlap.
func fillDays(db *gorm.DB, cal map[int64]*pb.HallAvailability, filter *pb.HallBookingFetchRequest, classes []*pb.ClassInterval) error {
	if len(cal) == 0 {
		return nil
	}
	ids := make([]int64, 0, len(cal))
	for id := range cal {
		ids = append(ids, id)
	}
	var rows []models.HallBooking
	q := db.Select("hall_id,date,time_start,time_end,status").Where("hall_id IN ? AND status IN ?", ids, []string{"", "APPROVED", "PENDING"})
	if filter.DateFrom != "" {
		q = q.Where("date>=?", filter.DateFrom)
	}
	if filter.DateTo != "" {
		q = q.Where("date<=?", filter.DateTo)
	}
	if err := q.Find(&rows).Error; err != nil {
		return err
	}
	type key struct {
		id   int64
		date string
	}
	busy := map[key][]*pb.HallWindow{}
	add := func(id int64, date, start, end string, pending bool) {
		a := cal[id]
		if a == nil || pending && !a.ReservePending {
			return
		}
		if a.Days[date] == nil {
			a.Days[date] = &pb.HallFreeDay{}
		}
		w := &pb.HallWindow{Start: start, End: end}
		if pending {
			d := a.Days[date]
			d.Reserved = append(d.Reserved, w)
		}
		k := key{id, date}
		busy[k] = append(busy[k], w)
	}
	for _, b := range rows {
		add(b.HallID, b.Date, b.TimeStart, b.TimeEnd, b.Status == "PENDING")
	}
	for _, c := range classes {
		add(c.HallId, c.Date, c.TimeStart, c.TimeEnd, false)
	}
	for k, windows := range busy {
		a := cal[k.id]
		a.Days[k.date].Free = available(a, k.date, windows)
	}
	return nil
}

func (s *HallStorage) Availability(ctx context.Context, filter *pb.HallBookingFetchRequest, classes []*pb.ClassInterval, visible func(int64) (*pb.HallRules, error)) (map[int64]*pb.HallAvailability, error) {
	db := s.db.WithContext(ctx)
	q := db.Select("id,room_id")
	if filter.HallId != 0 {
		q = q.Where("id=?", filter.HallId)
	}
	var halls []models.Hall
	if err := q.Find(&halls).Error; err != nil {
		return nil, err
	}
	var ids []string
	rules := map[int64]*pb.HallRules{}
	for _, h := range halls {
		r, err := visible(h.ID)
		if err != nil {
			return nil, err
		}
		if r == nil {
			continue
		}
		rules[h.ID] = r
		if h.RoomID != "" {
			ids = append(ids, h.RoomID)
		}
	}
	var registry map[string]hallRoom
	if len(ids) > 0 && s.rooms != nil {
		// Missing registry information leaves linked rooms unavailable.
		registry, _ = s.rooms(ctx, ids, false)
	}
	cal := map[int64]*pb.HallAvailability{}
	for _, h := range halls {
		if r := rules[h.ID]; r != nil {
			cal[h.ID] = roomCalendar(h, registry[h.RoomID].Room, !r.AllowCompeting)
		}
	}
	return cal, fillDays(db, cal, filter, classes)
}

func (s *HallStorage) checkSlot(tx *gorm.DB, h models.Hall, b *models.HallBooking, reserve bool) error {
	var room hallRoom
	if h.RoomID != "" {
		var err error
		room, err = s.lookup(tx.Statement.Context, h.RoomID)
		if err != nil {
			return err
		}
	}
	seen := map[string]bool{}
	for _, name := range b.Equipment {
		if seen[name] || !slices.Contains(room.GetEquipment(), name) {
			return fmt.Errorf("%w: проверьте оснащение помещения", models.ErrHallBookingInvalid)
		}
		seen[name] = true
	}
	a := roomCalendar(h, room.Room, reserve)
	if a.Hours == nil || b.TimeStart < a.Hours.Start || b.TimeEnd > a.Hours.End {
		return errUnavailable
	}
	filter := &pb.HallBookingFetchRequest{HallId: h.ID, DateFrom: b.Date, DateTo: b.Date}
	var classes []*pb.ClassInterval
	if h.ClassRoom != "" {
		var err error
		classes, err = classIntervals(tx, filter)
		if err != nil {
			return err
		}
	}
	if h.RoomID != "" {
		published, err := s.published(tx.Statement.Context, map[string]int64{h.RoomID: h.ID}, filter, true)
		if err != nil {
			return err
		}
		classes = append(classes, published...)
	}
	if err := fillDays(tx, map[int64]*pb.HallAvailability{h.ID: a}, filter, classes); err != nil {
		return err
	}
	free := available(a, b.Date, nil)
	if d := a.Days[b.Date]; d != nil {
		free = d.Free
	}
	for _, w := range free {
		if w.Start <= b.TimeStart && b.TimeEnd <= w.End {
			return nil
		}
	}
	return models.ErrHallBookingTaken
}
