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
		rc.Handle(mux, rc.Cancel, s.schedule.Token, s.displaceBookings)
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
			out = append(out, rc.Slot{Room: rooms[b.HallID], BookingID: b.ID, Date: b.Date, Start: int32(start.Hour()*60 + start.Minute()), End: int32(end.Hour()*60 + end.Minute()), Pending: pending})
		}
		return nil
	})
	return
}

func (s *HallStorage) displaceBookings(ctx context.Context, in rc.Request) ([]rc.Slot, error) {
	if len(in.IDs) == 0 {
		return nil, errors.New("empty displacement")
	}
	// Delivery may be retried after a lost response. Never overwrite an earlier cancellation.
	return nil, s.db.WithContext(ctx).Model(&models.HallBooking{}).Where("id IN ? AND status IN ?", in.IDs, []string{"", "APPROVED"}).
		Updates(map[string]any{"status": "CANCELLED", "status_before_cancel": gorm.Expr("status"), "cancelled_at": gorm.Expr("NOW()"), "cancelled_by": "schedula", "cancellation_reason": "Кафедра назначила учебное занятие на это время. Выберите другое время или помещение."}).Error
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
