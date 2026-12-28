package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrStartStatusesUnavailable = errors.New("both start transition statuses must exist, be active and be non-terminal")

func (s *ServiceSettingsStorage) GetStartTransition(ctx context.Context, serviceID int64) (models.ServiceStartTransition, error) {
	var transition models.ServiceStartTransition
	err := s.db.WithContext(ctx).Table("services").
		Select("services.id AS service_id, COALESCE(t.from_status_id, 0) AS from_status_id, COALESCE(t.to_status_id, 0) AS to_status_id").
		Joins("LEFT JOIN service_start_transitions AS t ON t.service_id = services.id").
		Where("services.id = ?", serviceID).Take(&transition).Error
	return transition, err
}

func (s *ServiceSettingsStorage) UpdateStartTransition(ctx context.Context, serviceID int64, transition *models.ServiceStartTransition) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&service, serviceID).Error; err != nil {
			return err
		}
		if transition == nil {
			if err := tx.Delete(&models.ServiceStartTransition{}, serviceID).Error; err != nil {
				return err
			}
		} else if err := lockStartStatuses(tx, *transition); err != nil {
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

func lockStartStatuses(tx *gorm.DB, transition models.ServiceStartTransition) error {
	return lockTransitionStatuses(tx, transition.FromStatusID, transition.ToStatusID, false)
}

func lockTransitionStatuses(tx *gorm.DB, fromID, toID int64, terminalDestination bool) error {
	var statuses []models.Status
	err := tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).
		Where("active AND ((id = ? AND NOT terminal) OR (id = ? AND terminal = ?))", fromID, toID, terminalDestination).
		Order("id ASC").Find(&statuses).Error
	if err != nil {
		return err
	}
	if len(statuses) == 2 {
		return nil
	}
	if terminalDestination {
		return ErrCompleteStatusesUnavailable
	}
	return ErrStartStatusesUnavailable
}
