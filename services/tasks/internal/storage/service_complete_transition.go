package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrCompleteStatusesUnavailable = errors.New("completion requires an active non-terminal source and an active terminal destination")

func (s *ServiceSettingsStorage) GetCompleteTransition(ctx context.Context, serviceID int64) (models.ServiceCompleteTransition, error) {
	var transition models.ServiceCompleteTransition
	err := s.db.WithContext(ctx).Table("services").
		Select("services.id AS service_id, COALESCE(t.from_status_id, 0) AS from_status_id, COALESCE(t.to_status_id, 0) AS to_status_id").
		Joins("LEFT JOIN service_complete_transitions AS t ON t.service_id = services.id").
		Where("services.id = ?", serviceID).Take(&transition).Error
	return transition, err
}

func (s *ServiceSettingsStorage) UpdateCompleteTransition(ctx context.Context, serviceID int64, transition *models.ServiceCompleteTransition) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&service, serviceID).Error; err != nil {
			return err
		}
		if transition == nil {
			if err := tx.Delete(&models.ServiceCompleteTransition{}, serviceID).Error; err != nil {
				return err
			}
		} else if err := lockTransitionStatuses(tx, transition.FromStatusID, transition.ToStatusID, true); err != nil {
			return err
		} else if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "service_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"from_status_id", "to_status_id"}),
		}).Create(transition).Error; err != nil {
			return err
		}
		return checkDisputeSettings(tx, serviceID)
	})
}
