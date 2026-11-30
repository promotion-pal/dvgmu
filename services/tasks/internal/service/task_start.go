package service

import (
	"context"
	"fmt"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) StartTask(ctx context.Context, actorID, taskUUID string, expectedVersion int64) (models.Task, error) {
	id, err := validateTaskLookup(actorID, taskUUID)
	if err != nil {
		return models.Task{}, err
	}
	if expectedVersion <= 0 {
		return models.Task{}, fmt.Errorf("%w: expected_version must be positive", ErrInvalidTask)
	}
	return s.storage.Start(ctx, id, actorID, expectedVersion)
}
