package storage

import (
	"context"
	"errors"
	"fmt"

	"net/http"
	"slices"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	rc "fesmu/contract/roomcalendar"
	enums "fesmu/contract/schedula/enum"
	"gorm.io/gorm"
)

func (s *Storage) ConnectPortal(mux *http.ServeMux, url, token string) {
	if url == "" || token == "" {
		return
	}
	s.portal = &rc.Client{URL: url, Token: token}
	rc.Handle(mux, rc.Published, token, s.publishedRooms)
}

type lecture struct {
	EventID, Room, Date string
	Start, EndMinute    int32
}

func publishedQuery(db *gorm.DB) *gorm.DB {
	// Allocations replace the primary room when a lesson spans multiple rooms.
	return db.Table("events e").Select("e.id AS event_id, COALESCE(a.room_id,e.room_id) AS room, to_char(e.date,'YYYY-MM-DD') AS date,e.start_minute AS start,e.start_minute+e.duration_minutes AS end_minute").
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
	for _, slot := range slots {
		d, ok := byDate[slot.Date]
		if !ok {
			continue
		}
		b := models.Booking{ID: fmt.Sprintf("hall-%d", slot.BookingID), RoomID: slot.Room, Date: d, StartMinute: slot.Start, DurationMinutes: slot.End - slot.Start, Title: "Бронирование помещения"}
		if !slot.Pending {
			b.PortalReservation = true
		}
		c.Bookings = append(c.Bookings, b)
	}
	return nil
}

// Run only on real publication attempts, never on a preview. Record
// conflicts in the portal while rolling back the unpublished schedule.
func (s *Storage) guardPublication(ctx context.Context) error {
	if s.portal == nil || len(s.changed) == 0 {
		return nil
	}
	var lessons []lecture
	if err := publishedQuery(s.db).Where("e.id IN ?", s.changed).Scan(&lessons).Error; err != nil || len(lessons) == 0 {
		return err
	}
	req := rc.Request{Guard: true, From: lessons[0].Date}
	type key struct{ room, date string }
	bySlot := map[key][]lecture{}
	seen := map[string]bool{}
	for _, l := range lessons {
		k := key{l.Room, l.Date}
		bySlot[k] = append(bySlot[k], l)
		req.Lessons = append(req.Lessons, rc.Lesson{EventID: l.EventID, Room: l.Room, Date: l.Date, Start: l.Start, End: l.EndMinute})
		if !seen[l.Room] {
			req.Rooms = append(req.Rooms, l.Room)
			seen[l.Room] = true
		}
		req.From = min(req.From, l.Date)
		req.To = max(req.To, l.Date)
	}
	if err := s.db.Exec("SELECT pg_advisory_xact_lock(731445254)").Error; err != nil {
		return err
	}
	slots, err := s.bookings(ctx, req)
	if err != nil {
		return err
	}
	for _, b := range slots {
		for _, l := range bySlot[key{b.Room, b.Date}] {
			if l.Start < b.End && b.Start < l.EndMinute {
				if b.Kept {
					return connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("Ответственный сохранил бронь на %s. Выберите другое время или помещение.", b.Date))
				}
				return connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("На %s с %02d:%02d помещение занято. Публикация заблокирована. Обратитесь к ответственному за бронирование или выберите другое время.", b.Date, b.Start/60, b.Start%60))
			}
		}
	}
	return nil
}
