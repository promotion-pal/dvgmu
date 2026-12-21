package storage

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/domain/models"
	entity "fesmu/contract/fesmu/entity/v1"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Only enrich already-authorized staff results. Public calendars and
// applicants never receive unpublished schedule proposals.
func (s *HallStorage) AttachConflicts(ctx context.Context, bookings []*entity.HallBooking) error {
	index := map[int64]*entity.HallBooking{}
	var ids []int64
	for _, b := range bookings {
		ids = append(ids, b.Id)
		index[b.Id] = b
	}
	if len(ids) == 0 {
		return nil
	}
	var rows []struct {
		ID, BookingID          int64
		StartMinute, EndMinute int
	}
	if err := s.db.WithContext(ctx).Table("hall_schedule_conflicts c").Select("c.id,c.booking_id,c.start_minute,c.end_minute").Joins("JOIN hall_bookings b ON b.id=c.booking_id").Where("c.booking_id IN ? AND c.decision IS NULL AND b.status IN ?", ids, []string{"APPROVED", ""}).Order("c.id").Scan(&rows).Error; err != nil {
		return err
	}
	clock := func(m int) string { return fmt.Sprintf("%02d:%02d", m/60, m%60) }
	for _, row := range rows {
		b := index[row.BookingID]
		b.Conflicts = append(b.Conflicts, &entity.HallConflict{Id: row.ID, TimeStart: clock(row.StartMinute), TimeEnd: clock(row.EndMinute)})
		b.ReasonRequired = true
	}
	return nil
}

func (s *HallStorage) ResolveConflict(ctx context.Context, id, conflict int64, actor string, cancel bool, reason string) error {
	stale := connect.NewError(connect.CodeFailedPrecondition, errors.New("Конфликт уже закрыт или бронь изменилась"))
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var b models.HallBooking
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&b, "id=?", id).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return stale
		}
		if err != nil {
			return err
		}
		r, err := s.authorizeHall(tx, b.HallID, true)
		if err != nil {
			return err
		}
		if b.Status != "APPROVED" && b.Status != "" {
			return stale
		}
		decision := "KEEP"
		if cancel {
			if reason == "" {
				return connect.NewError(connect.CodeInvalidArgument, errors.New("Укажите причину отмены"))
			}
			if !CanCancelHall(r, &b, false, time.Now()) {
				return connect.NewError(connect.CodeFailedPrecondition, errors.New("Отмена недоступна по правилам помещения"))
			}
			decision = "CANCEL"
		}
		res := tx.Table("hall_schedule_conflicts").Where("id=? AND booking_id=? AND decision IS NULL", conflict, id).Updates(map[string]any{"decision": decision, "decided_by": actor, "decided_at": gorm.Expr("now()")})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return stale
		}
		if cancel {
			return cancelBooking(tx, &b, actor, reason)
		}
		return nil
	})
}
