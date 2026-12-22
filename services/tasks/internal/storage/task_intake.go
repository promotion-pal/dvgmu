package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrTaskIntakeAccessDenied = errors.New("registration on behalf of an applicant requires direction intake access")

func (s *TaskStorage) CheckIntakeGrant(ctx context.Context, actor string, serviceID int64) error {
	return checkIntakeGrant(s.db.WithContext(ctx), actor, serviceID, false)
}

func checkIntakeGrant(tx *gorm.DB, actor string, serviceID int64, lock bool) error {
	var service models.Service
	query := tx.Select("direction_id", "confidential")
	if lock {
		query = query.Clauses(clause.Locking{Strength: "SHARE"})
	}
	err := query.Take(&service, serviceID).Error
	if err == nil && service.Confidential {
		return ErrTaskIntakeAccessDenied
	}
	if err == nil {
		err = directionGrant(tx, service.DirectionID, models.DirectionRegistrar, actor, lock)
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrTaskIntakeAccessDenied
	}
	return err
}
