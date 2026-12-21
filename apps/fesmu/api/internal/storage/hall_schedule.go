package storage

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/domain/models"
	pb "fesmu/contract/fesmu/service/v1"
	rc "fesmu/contract/roomcalendar"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *HallStorage) ConfigureSchedule(url, token string) {
	s.schedule = nil
	if token != "" {
		s.schedule = &rc.Client{URL: url, Token: token}
	}
}
func (s *HallStorage) Mount(mux *http.ServeMux, _ ...connect.HandlerOption) []string {
	if s.schedule != nil {
		rc.Handle(mux, rc.Bookings, s.schedule.Token, s.calendarBookings)

	}
	return nil
}

// Lock the same rows as booking creation and approval. The scheduler has
// already taken its publication lock before requesting a guarded snapshot.
func (s *HallStorage) calendarBookings(ctx context.Context, in rc.Request) (out []rc.Slot, err error) {
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Select("id,room_id").Where("room_id IS NOT NULL AND room_id<>''").Order("id")
		if len(in.Rooms) > 0 {
			q = q.Where("room_id IN ?", in.Rooms)
		}
		if in.Guard {
			q = q.Clauses(clause.Locking{Strength: "UPDATE"})
		}
		var halls []models.Hall
		if e := q.Find(&halls).Error; e != nil {
			return e
		}
		if len(halls) == 0 {
			return nil
		}
		ids := make([]int64, 0, len(halls))
		rooms := map[int64]string{}
		for _, h := range halls {
			ids = append(ids, h.ID)
			rooms[h.ID] = h.RoomID
		}
		cfg, e := readHallSettings(tx, false)
		if e != nil {
			return e
		}
		var rows []models.HallBooking
		q = tx.Select("id,hall_id,date,time_start,time_end,status").Where("hall_id IN ? AND status IN ?", ids, []string{"", "APPROVED", "PENDING"})
		if in.From != "" {
			q = q.Where("date>=?", in.From)
		}
		if in.To != "" {
			q = q.Where("date<=?", in.To)
		}
		if e = q.Find(&rows).Error; e != nil {
			return e
		}
		type slotKey struct{ room, date string }
		attempts := map[slotKey][]rc.Lesson{}
		if in.Guard {
			for _, l := range in.Lessons {
				if l.EventID == "" || l.Start < 0 || l.End > 1440 || l.Start >= l.End {
					return errors.New("invalid lesson")
				}
				k := slotKey{l.Room, l.Date}
				attempts[k] = append(attempts[k], l)
			}
		}
		for _, b := range rows {
			r := HallRulesFor(cfg, b.HallID)
			pending := b.Status == "PENDING"
			if pending && (r.AllowCompeting || r.ClassPriority) {
				continue
			}
			start, e := time.Parse("15:04", b.TimeStart)
			if e != nil {
				return e
			}
			end, e := time.Parse("15:04", b.TimeEnd)
			if e != nil {
				return e
			}
			slot := rc.Slot{Room: rooms[b.HallID], BookingID: b.ID, Date: b.Date, Start: int32(start.Hour()*60 + start.Minute()), End: int32(end.Hour()*60 + end.Minute()), Pending: pending}
			out = append(out, slot)
			if pending {
				continue
			}
			for _, l := range attempts[slotKey{slot.Room, slot.Date}] {
				if slot.Start >= l.End || slot.End <= l.Start {
					continue
				}
				result := tx.Exec(`INSERT INTO hall_schedule_conflicts(booking_id,event_id,start_minute,end_minute)
 SELECT id,?,?,? FROM hall_bookings WHERE id=? AND status IN ('APPROVED','')
 ON CONFLICT DO NOTHING`, l.EventID, l.Start, l.End, b.ID)
				if result.Error != nil {
					return result.Error
				}
				if result.RowsAffected == 0 {
					var kept int64
					if err := tx.Table("hall_schedule_conflicts").Where("booking_id=? AND event_id=? AND start_minute=? AND end_minute=? AND decision='KEEP'", b.ID, l.EventID, l.Start, l.End).Count(&kept).Error; err != nil {
						return err
					}
					if kept > 0 {
						out[len(out)-1].Kept = true
					}
				}
			}

		}
		return nil
	})
	return
}

func (s *HallStorage) published(ctx context.Context, rooms map[string]int64, f *pb.HallBookingFetchRequest, guard bool) ([]*pb.ClassInterval, error) {
	if s.schedule == nil || len(rooms) == 0 {
		return nil, nil
	}
	req := rc.Request{From: f.DateFrom, To: f.DateTo, Guard: guard}
	for id := range rooms {
		req.Rooms = append(req.Rooms, id)
	}
	slots, err := s.schedule.Call(ctx, rc.Published, req)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("Не удалось проверить учебное расписание. Повторите попытку позже."))
	}
	clock := func(m int32) string { return fmt.Sprintf("%02d:%02d", m/60, m%60) }
	var classes []*pb.ClassInterval
	for _, slot := range slots {
		if id, ok := rooms[slot.Room]; ok {
			classes = append(classes, &pb.ClassInterval{HallId: id, Date: slot.Date, TimeStart: clock(slot.Start), TimeEnd: clock(slot.End)})
		}
	}
	return classes, nil
}
