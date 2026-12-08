package service

import (
	"context"
	"fmt"
	"time"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) UpdateSchedule(ctx context.Context, actor, uuid string, version int64, priorityID *int64, dueAt *time.Time) (models.Task, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return models.Task{}, err
	}
	if version <= 0 || (priorityID != nil && *priorityID <= 0) {
		return models.Task{}, fmt.Errorf("%w: expected_version and priority_id must be positive", ErrInvalidTask)
	}
	if dueAt != nil {
		normalized := dueAt.UTC().Truncate(time.Microsecond)
		dueAt = &normalized
	}
	return s.storage.UpdateSchedule(ctx, actor, id, version, priorityID, dueAt)
}
