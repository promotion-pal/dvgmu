package service

import (
	"context"
	"fmt"
	"strings"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) GetQueueTaskHistory(ctx context.Context, viewer, queue, uuid string, after int64) ([]models.TaskEvent, int64, error) {
	id, err := validateTaskLookup(viewer, uuid)
	if err != nil {
		return nil, 0, err
	}
	queue = strings.TrimSpace(queue)
	if !validQueueLookupCode(queue) || after < 0 {
		return nil, 0, fmt.Errorf("%w: valid queue_code and non-negative after_id required", ErrInvalidTask)
	}
	const pageSize = 50
	events, err := s.storage.GetQueueTaskHistory(ctx, viewer, queue, id, after, pageSize+1)
	if err != nil {
		return nil, 0, err
	}
	if len(events) > pageSize {
		return events[:pageSize], events[pageSize-1].ID, nil
	}
	return events, 0, nil
}
