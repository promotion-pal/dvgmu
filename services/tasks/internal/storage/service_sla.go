package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

func (s *ServiceSettingsStorage) GetSLA(ctx context.Context, id int64) (int32, error) {
	var service models.Service
	err := s.db.WithContext(ctx).Select("sla_completion_minutes").Take(&service, id).Error
	return service.SLACompletionMinutes, err
}

func (s *ServiceSettingsStorage) UpdateSLA(ctx context.Context, id int64, minutes int32) error {
	result := s.db.WithContext(ctx).Model(&models.Service{}).
		Where("id = ?", id).Update("sla_completion_minutes", minutes)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
