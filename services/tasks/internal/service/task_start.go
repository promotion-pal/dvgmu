package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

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
func (s *TaskService) CompleteTask(ctx context.Context, actorID, taskUUID string, expectedVersion int64, result string) (models.Task, error) {
	id, err := validateTaskLookup(actorID, taskUUID)
	if err != nil {
		return models.Task{}, err
	}
	if expectedVersion <= 0 {
		return models.Task{}, fmt.Errorf("%w: expected_version must be positive", ErrInvalidTask)
	}
	result = strings.TrimSpace(result)
	if result == "" || strings.ContainsRune(result, 0) || utf8.RuneCountInString(result) > 4000 {
		return models.Task{}, fmt.Errorf("%w: result must contain between 1 and 4000 characters", ErrInvalidTask)
	}
	return s.storage.Complete(ctx, id, actorID, expectedVersion, result)
}
