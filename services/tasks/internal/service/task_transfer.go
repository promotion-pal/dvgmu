package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) TransferTask(ctx context.Context, actorID, taskUUID, queueCode, reason string, expectedVersion int64) (models.Task, error) {
	id, err := validateTaskLookup(actorID, taskUUID)
	if err != nil {
		return models.Task{}, err
	}
	queueCode = strings.TrimSpace(queueCode)
	if !validQueueLookupCode(queueCode) {
		return models.Task{}, fmt.Errorf("%w: provide a valid target_queue_code", ErrInvalidTask)
	}
	if expectedVersion <= 0 {
		return models.Task{}, fmt.Errorf("%w: expected_version must be positive", ErrInvalidTask)
	}
	reason = strings.TrimSpace(reason)
	if reason == "" || strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > 4000 {
		return models.Task{}, fmt.Errorf("%w: reason must contain between 1 and 4000 characters", ErrInvalidTask)
	}
	return s.storage.Transfer(ctx, id, actorID, queueCode, reason, expectedVersion)
}

func (s *TaskService) ListTransferTargets(ctx context.Context, actorID, taskUUID, after string, pageSize int32) ([]models.Queue, string, error) {
	id, err := validateTaskLookup(actorID, taskUUID)
	if err != nil {
		return nil, "", err
	}
	limit, err := queuePageSize(after, pageSize)
	if err != nil {
		return nil, "", fmt.Errorf("%w: %s", ErrInvalidTask, err)
	}
	queues, err := s.storage.ListTransferTargets(ctx, id, actorID, after, limit+1)
	if err != nil {
		return nil, "", err
	}
	page, next := queuePage(queues, limit)
	return page, next, nil
}
