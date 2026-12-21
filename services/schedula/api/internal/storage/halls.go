package storage

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	rc "fesmu/contract/roomcalendar"
	enums "fesmu/contract/schedula/enum"
	"gorm.io/gorm"
)

type deptKey struct{}

func WithDepartments(ctx context.Context, ids []int32) context.Context {
	return context.WithValue(ctx, deptKey{}, ids)
}

func (s *Storage) ConnectPortal(ctx context.Context, mux *http.ServeMux, url, token string) {
	if url == "" || token == "" {
		return
	}
	s.portal = &rc.Client{URL: url, Token: token}
	rc.Handle(mux, rc.Published, token, s.publishedRooms)
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.DeliverHallCancellations(ctx)
			}
		}
	}()
}

type lecture struct {
	Room, Date                     string
	Start, EndMinute, DepartmentID int32
}

func publishedQuery(db *gorm.DB) *gorm.DB {
	// Allocations replace the primary room when a lesson spans multiple rooms.
	return db.Table("events e").Select("COALESCE(a.room_id,e.room_id) AS room, to_char(e.date,'YYYY-MM-DD') AS date,e.start_minute AS start,e.start_minute+e.duration_minutes AS end_minute,e.department_id").
		Joins("LEFT JOIN event_rooms a ON a.event_id=e.id").
		Where("e.deleted_at IS NULL AND e.status=? AND e.start_minute IS NOT NULL AND COALESCE(a.room_id,e.room_id) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.date=e.date)", enums.EventStatus_EVENT_STATUS_PUBLISHED)
}

// Bookings take a hall lock before this read. Never wait here for a
// publisher that may itself be waiting for that hall.
func (s *Storage) publishedRooms(ctx context.Context, in rc.Request) (out []rc.Slot, err error) {
	if len(in.Rooms) == 0 {
		return nil, errors.New("rooms required")
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if in.Guard {
			var ok bool
			if e := tx.Raw("SELECT pg_try_advisory_xact_lock_shared(731445254)").Scan(&ok).Error; e != nil {
				return e
			}
			if !ok {
				return errors.New("publication in progress")
			}
		}
		q := publishedQuery(tx).Where("COALESCE(a.room_id,e.room_id) IN ?", in.Rooms)
		if in.From != "" {
			q = q.Where("e.date>=?", in.From)
		}
		if in.To != "" {
			q = q.Where("e.date<=?", in.To)
		}
		var rows []lecture
		if e := q.Order("e.date,e.start_minute,e.id").Scan(&rows).Error; e != nil {
			return e
		}
		for _, l := range rows {
			out = append(out, rc.Slot{Room: l.Room, Date: l.Date, Start: l.Start, End: l.EndMinute})
		}
		return nil
	})
	return
}

// Only the sole owning department can displace a booking. Use actual MDM
// membership, never the expanded list of departments visible to an admin.
func (s *Storage) owners(ctx context.Context) (map[string]int32, error) {
	ids, _ := ctx.Value(deptKey{}).([]int32)
	var rows []DepartmentRoom
	if err := s.db.WithContext(ctx).Table("department_rooms").Select("room_id,min(department_id) AS department_id").Group("room_id").Having("count(*)=1").Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := map[string]int32{}
	for _, r := range rows {
		if slices.Contains(ids, r.DepartmentID) {
			out[r.RoomID] = r.DepartmentID
		}
	}
	return out, nil
}
func (s *Storage) bookings(ctx context.Context, request rc.Request) ([]rc.Slot, error) {
	rows, err := s.portal.Call(ctx, rc.Bookings, request)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("Не удалось проверить бронирования помещений. Повторите попытку позже."))
	}
	return rows, nil
}

func (s *Storage) appendHalls(ctx context.Context, dates []time.Time, c *Catalog) error {
	byDate := map[string]time.Time{}
	for _, d := range dates {
		byDate[d.Format(time.DateOnly)] = d
	}
	slots, err := s.bookings(ctx, rc.Request{From: slices.MinFunc(dates, time.Time.Compare).Format(time.DateOnly), To: slices.MaxFunc(dates, time.Time.Compare).Format(time.DateOnly)})
	if err != nil || len(slots) == 0 {
		return err
	}
	owners, err := s.owners(ctx)
	if err != nil {
		return err
	}
	for _, slot := range slots {
		d, ok := byDate[slot.Date]
		if !ok {
			continue
		}
		b := models.Booking{ID: fmt.Sprintf("hall-%d", slot.BookingID), RoomID: slot.Room, Date: d, StartMinute: slot.Start, DurationMinutes: slot.End - slot.Start, Title: "Бронирование помещения"}
		if !slot.Pending {
			b.PriorityDepartment = owners[slot.Room]
		}
		c.Bookings = append(c.Bookings, b)
	}
	return nil
}

// Validate final rows, including moves and multi-room lessons, in the same
// transaction as publication. Only committed changes can trigger cancellation.
func (s *Storage) guardPublication(ctx context.Context) (bool, error) {
	if s.portal == nil || len(s.changed) == 0 {
		return false, nil
	}
	var lessons []lecture
	if err := publishedQuery(s.db).Where("e.id IN ?", s.changed).Scan(&lessons).Error; err != nil || len(lessons) == 0 {
		return false, err
	}
	owners, err := s.owners(ctx)
	if err != nil {
		return false, err
	}
	req := rc.Request{Guard: true, From: lessons[0].Date}
	type key struct{ room, date string }
	bySlot := map[key][]lecture{}
	seen := map[string]bool{}
	for _, l := range lessons {
		k := key{l.Room, l.Date}
		bySlot[k] = append(bySlot[k], l)
		if !seen[l.Room] {
			req.Rooms = append(req.Rooms, l.Room)
			seen[l.Room] = true
		}
		req.From = min(req.From, l.Date)
		req.To = max(req.To, l.Date)
	}
	if err = s.db.Exec("SELECT pg_advisory_xact_lock(731445254)").Error; err != nil {
		return false, err
	}
	slots, err := s.bookings(ctx, req)
	if err != nil {
		return false, err
	}
	queued := false
	for _, b := range slots {
		for _, l := range bySlot[key{b.Room, b.Date}] {
			if l.Start >= b.End || b.Start >= l.EndMinute {
				continue
			}
			if b.Pending || l.DepartmentID <= 0 || owners[b.Room] != l.DepartmentID {
				return false, connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("На %s помещение зарезервировано. Выберите другое время или аудиторию.", l.Date))
			}
			if err = s.db.Exec("INSERT INTO hall_displacements(booking_id) VALUES (?) ON CONFLICT DO NOTHING", b.BookingID).Error; err != nil {
				return false, err
			}
			queued = true
		}
	}
	return queued, nil
}

func (s *Storage) DeliverHallCancellations(ctx context.Context) {
	if s.portal == nil {
		return
	}
	var ids []int64
	db := s.db.WithContext(ctx)
	err := db.Table("hall_displacements").Order("created_at").Limit(500).Pluck("booking_id", &ids).Error
	if err == nil && len(ids) > 0 {
		_, err = s.portal.Call(ctx, rc.Cancel, rc.Request{IDs: ids})
		if err == nil {
			err = db.Exec("DELETE FROM hall_displacements WHERE booking_id IN ?", ids).Error
		}
	}
	if err != nil && ctx.Err() == nil {
		slog.Warn("hall cancellation delivery deferred", "error", err)
	}
}
