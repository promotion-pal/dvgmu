package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"github.com/google/uuid"
)

type EligibleAssignee struct {
	UserUUID  string
	FullName  string
	OpenTasks uint32
}

func (s *TaskService) ListEligibleAssignees(ctx context.Context, actorID, taskUUID, after string, pageSize int32, activeUserFullName func(context.Context, string) (string, error)) ([]EligibleAssignee, string, error) {
	id, err := validateTaskLookup(actorID, taskUUID)
	if err != nil {
		return nil, "", err
	}
	if pageSize < 0 || pageSize > 50 {
		return nil, "", fmt.Errorf("%w: page_size must be between 0 and 50", ErrInvalidTask)
	}
	if pageSize == 0 {
		pageSize = 20
	}
	if after != "" {
		after, err = assignmentUUID(after, "after_user_uuid")
		if err != nil {
			return nil, "", err
		}
	}
	limit := int(pageSize)
	roster, err := s.storage.ListAssignmentRoster(ctx, id, actorID, after, limit+1)
	if err != nil {
		return nil, "", err
	}
	var next string
	if len(roster) > limit {
		roster = roster[:limit]
		next = roster[limit-1]
	}
	workload, err := s.storage.VisibleWorkload(ctx, actorID, roster)
	if err != nil {
		return nil, "", err
	}
	users := make([]EligibleAssignee, 0, len(roster))
	for _, user := range roster {
		name, err := activeUserFullName(ctx, user)
		if connect.CodeOf(err) == connect.CodeNotFound {
			continue
		}
		if err != nil {
			return nil, "", err
		}
		users = append(users, EligibleAssignee{UserUUID: user, FullName: name, OpenTasks: workload[user]})
	}
	return users, next, nil
}

func (s *TaskService) AssignTask(ctx context.Context, actorID, taskUUID, assigneeUUID string, expectedVersion int64, replaceExisting bool, reason string, requireActiveUser func(context.Context, string) error) (models.Task, error) {
	id, err := validateTaskLookup(actorID, taskUUID)
	if err != nil {
		return models.Task{}, err
	}
	assignee, err := assignmentUUID(assigneeUUID, "assignee_uuid")
	if err != nil {
		return models.Task{}, err
	}
	if expectedVersion <= 0 {
		return models.Task{}, fmt.Errorf("%w: expected_version must be positive", ErrInvalidTask)
	}
	reason = strings.TrimSpace(reason)
	if (replaceExisting && (reason == "" || strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > 4000)) || (!replaceExisting && reason != "") {
		return models.Task{}, fmt.Errorf("%w: reason must contain 1–4000 characters when replacing an executor", ErrInvalidTask)
	}
	return s.storage.Assign(ctx, id, actorID, assignee, expectedVersion, replaceExisting, reason, requireActiveUser)
}

func assignmentUUID(value, field string) (string, error) {
	id, err := uuid.Parse(strings.TrimSpace(value))
	if err != nil || id == uuid.Nil {
		return "", fmt.Errorf("%w: provide a valid %s", ErrInvalidTask, field)
	}
	return id.String(), nil
}
