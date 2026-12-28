package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

func (s *TaskStorage) GetQueueTaskHistory(ctx context.Context, viewer, queue, uuid string, after int64, limit int) ([]models.TaskEvent, error) {
	var events []models.TaskEvent
	err := s.withQueueView(ctx, viewer, queue, func(query *gorm.DB) error {
		var task models.Task
		if err := query.Where("NOT tasks.confidential").Select("tasks.id").Where("tasks.uuid = ?", uuid).Take(&task).Error; err != nil {
			return err
		}
		return query.Session(&gorm.Session{NewDB: true}).
			Where("task_id = ? AND id > ? AND kind IN ? AND NOT internal", task.ID, after, []string{"assigned", "reassigned", "transferred", "stage_advanced", "priority_changed", "deadline_changed"}).
			Order("id ASC").Limit(limit).Find(&events).Error
	})
	return events, err
}
