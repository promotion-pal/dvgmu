package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) GetResultReview(ctx context.Context, actor, uuid string) (models.TaskResultReviewDetails, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return models.TaskResultReviewDetails{}, err
	}
	return s.storage.GetResultReview(ctx, actor, id)
}

func (s *TaskService) DecideResult(ctx context.Context, actor, uuid string, version int64, accept bool, reason string) (models.Task, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return models.Task{}, err
	}
	reason = strings.TrimSpace(reason)
	if version <= 0 || (!accept && reason == "") || (accept && reason != "") || strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > 4000 {
		return models.Task{}, fmt.Errorf("%w: provide a positive version and a reason of 1–4000 characters only when returning the result", ErrInvalidTask)
	}
	return s.storage.DecideResult(ctx, actor, id, version, accept, reason)
}

func (s *ServiceSettingsService) GetResultReviewSettings(ctx context.Context, id int64) (models.ServiceResultReviewSettings, error) {
	if id <= 0 {
		return models.ServiceResultReviewSettings{}, ErrInvalidServiceSettings
	}
	return s.storage.GetResultReviewSettings(ctx, id)
}

func (s *ServiceSettingsService) UpdateResultReviewSettings(ctx context.Context, id int64, config *models.ServiceResultReviewSettings, requireActiveUser func(context.Context, string) error) error {
	if id <= 0 || (config != nil && (config.WaitingStatusID <= 0 || config.ReviewTimeoutMinutes <= 0)) {
		return ErrInvalidServiceSettings
	}
	if config != nil {
		config.ServiceID = id
		if config.ReviewerUUID != nil {
			reviewer, err := assignmentUUID(*config.ReviewerUUID, "reviewer_uuid")
			if err != nil {
				return fmt.Errorf("%w: invalid reviewer UUID", ErrInvalidServiceSettings)
			}
			if err := requireActiveUser(ctx, reviewer); err != nil {
				return err
			}
			config.ReviewerUUID = &reviewer
		}
	}
	return s.storage.UpdateResultReviewSettings(ctx, id, config)
}

func (s *TaskService) ListResultReviews(ctx context.Context, reviewer string, after *models.TaskResultReviewCursor, pageSize int32) ([]models.TaskResultReviewListItem, *models.TaskResultReviewCursor, error) {
	if strings.TrimSpace(reviewer) == "" {
		return nil, nil, ErrTaskApplicantRequired
	}
	if pageSize < 0 || pageSize > 100 || (after != nil && after.TaskID <= 0) {
		return nil, nil, fmt.Errorf("%w: invalid review page size or cursor", ErrInvalidTask)
	}
	if pageSize == 0 {
		pageSize = 20
	}
	items, err := s.storage.ListResultReviews(ctx, reviewer, after, int(pageSize)+1)
	if err != nil {
		return nil, nil, err
	}
	if len(items) > int(pageSize) {
		return items[:pageSize], &items[pageSize-1].TaskResultReviewCursor, nil
	}
	return items, nil, nil
}
