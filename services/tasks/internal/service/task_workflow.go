package service

import (
	"context"
	"fmt"
	"math"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/storage"
)

func (s *TaskService) GetWorkflowActions(ctx context.Context, actor, uuid string) (storage.TaskWorkflowActions, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return storage.TaskWorkflowActions{}, err
	}
	return s.storage.GetWorkflowActions(ctx, id, actor)
}

func (s *TaskService) ExecuteWorkflowAction(ctx context.Context, actor, uuid, action, comment string, expectedVersion int64) (storage.TaskWorkflowResult, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return storage.TaskWorkflowResult{}, err
	}
	action, comment = strings.TrimSpace(action), strings.TrimSpace(comment)
	if expectedVersion <= 0 || expectedVersion == math.MaxInt64 || !catalogCodePattern.MatchString(action) ||
		strings.ContainsRune(comment, 0) || utf8.RuneCountInString(comment) > 4000 {
		return storage.TaskWorkflowResult{}, fmt.Errorf("%w: provide a valid action code, version and comment of up to 4000 characters", ErrInvalidTask)
	}
	return s.storage.ExecuteWorkflowAction(ctx, id, actor, action, comment, expectedVersion)
}
