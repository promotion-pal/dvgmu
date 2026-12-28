package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

func (s *ServiceSettingsStorage) GetSLA(ctx context.Context, id int64) (int32, int32, bool, error) {
	var service struct {
		SLACompletionMinutes, WarningHours int32
		NotifyOverdue                      bool
	}
	err := s.db.WithContext(ctx).Model(&models.Service{}).Select("sla_completion_minutes", "warning_hours", "notify_overdue").Where("id=?", id).Take(&service).Error
	return service.SLACompletionMinutes, service.WarningHours, service.NotifyOverdue, err
}

func (s *ServiceSettingsStorage) UpdateSLA(ctx context.Context, id int64, minutes int32, hours *int32, overdue bool) error {
	updates := map[string]any{"sla_completion_minutes": minutes}
	if hours != nil {
		updates["warning_hours"] = *hours
		updates["notify_overdue"] = overdue
	}
	result := s.db.WithContext(ctx).Model(&models.Service{}).
		Where("id = ?", id).Updates(updates)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
