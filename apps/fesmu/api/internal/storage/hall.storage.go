package storage

import (
	"context"
	"database/sql"
	"errors"

	"dvgmu/api/internal/domain/models"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type HallStorage struct {
	rooms roomLookup
	db    *gorm.DB
}

func HallStorageNew(db *gorm.DB) *HallStorage {
	return &HallStorage{db: db}
}

func (s *HallStorage) HallFetch(ctx context.Context) ([]*models.Hall, error) {
	var records []*models.Hall

	if err := s.db.WithContext(ctx).Order("id").Find(&records).Error; err != nil {
		return nil, err
	}

	s.enrich(ctx, records)
	return records, nil
}

func (s *HallStorage) HallBookingFetch(ctx context.Context, filter models.HallBookingFilter) ([]*models.HallBooking, error) {
	q := s.db.WithContext(ctx).Model(&models.HallBooking{})
	if filter.HallID != 0 {
		q = q.Where("hall_id = ?", filter.HallID)
	}
	if filter.ApplicantID != "" {
		q = q.Where("applicant_id = ?", filter.ApplicantID)
	}
	// Dates are stored as ISO strings, so they compare correctly as text.
	if filter.DateFrom != "" {
		q = q.Where("date >= ?", filter.DateFrom)
	}
	if filter.DateTo != "" {
		q = q.Where("date <= ?", filter.DateTo)
	}

	if filter.ApprovedOnly {
		q = q.Where("status = ? OR status = ''", "APPROVED")
	}
	var records []*models.HallBooking
	if err := q.Order("date, time_start, hall_id").Find(&records).Error; err != nil {
		return nil, err
	}

	return records, nil
}

// HallBookingCreate saves a booking unless it overlaps another one of the same
// hall. The hall row is locked for the check-and-insert, so two concurrent
// requests for the same hall are serialized and can't both win the slot.
func (s *HallStorage) HallBookingCreate(ctx context.Context, booking *models.HallBooking) (int64, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var hall models.Hall
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&hall, "id = ?", booking.HallID).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return models.ErrHallNotFound
			}
			return err
		}

		if err := s.checkRoom(tx, hall, booking); err != nil {
			return err
		}
		// [start, end) intervals overlap when each starts before the other ends.
		var overlapping int64
		err = tx.Model(&models.HallBooking{}).
			Where("status IN ?", []string{"PENDING", "APPROVED", ""}).
			Where("hall_id = ? AND date = ? AND time_start < ? AND time_end > ?",
				booking.HallID, booking.Date, booking.TimeEnd, booking.TimeStart).
			Count(&overlapping).Error
		if err != nil {
			return err
		}
		if overlapping > 0 {
			return models.ErrHallBookingTaken
		}

		return tx.Create(booking).Error
	}, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return 0, err
	}
	return booking.ID, nil
}

func (s *HallStorage) HallBookingStatusUpdate(ctx context.Context, id int64, status, comment, reviewer string) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var booking models.HallBooking
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&booking, "id = ?", id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return models.ErrHallBookingNotFound
			}
			return err
		}
		if booking.Status != "PENDING" {
			return models.ErrHallBookingDecided
		}
		if status == "APPROVED" {
			// Different pending requests may overlap. Serialize decisions and submissions per hall.
			var hall models.Hall
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&hall, "id = ?", booking.HallID).Error; err != nil {
				return err
			}
			if err := s.checkRoom(tx, hall, &booking); err != nil {
				return err
			}
			var overlaps int64
			if err := tx.Model(&models.HallBooking{}).Where("hall_id = ? AND date = ? AND status IN ? AND time_start < ? AND time_end > ?", booking.HallID, booking.Date, []string{"APPROVED", ""}, booking.TimeEnd, booking.TimeStart).Count(&overlaps).Error; err != nil {
				return err
			}
			if overlaps > 0 {
				return models.ErrHallBookingTaken
			}
		}
		return tx.Model(&booking).Updates(map[string]any{"status": status, "review_comment": comment, "reviewed_by": reviewer, "reviewed_at": gorm.Expr("NOW()")}).Error
	}, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
}

func (s *HallStorage) HallBookingDelete(ctx context.Context, id int64, actor, reason string) error {
	res := s.db.WithContext(ctx).Model(&models.HallBooking{}).Where("id = ? AND status IN ?", id, []string{"APPROVED", "", "PENDING"}).Updates(map[string]any{
		"status": "CANCELLED", "status_before_cancel": gorm.Expr("status"), "cancelled_by": actor, "cancellation_reason": reason, "cancelled_at": gorm.Expr("NOW()"),
	})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return models.ErrHallBookingNotFound
	}
	return nil
}
