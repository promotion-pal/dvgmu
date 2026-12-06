package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) DisputeResult(ctx context.Context, author, uuid string, version int64, reason string) (models.Task, error) {
	id, err := validateTaskLookup(author, uuid)
	if err != nil {
		return models.Task{}, err
	}
	reason = strings.TrimSpace(reason)
	if version <= 0 || reason == "" || strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > 4000 {
		return models.Task{}, fmt.Errorf("%w: positive expected_version and a reason of 1–4000 characters required", ErrInvalidTask)
	}
	return s.storage.DisputeResult(ctx, author, id, version, reason)
}

func (s *ServiceSettingsService) GetResultDisputeSettings(ctx context.Context, id int64) (models.ServiceResultDisputeSettings, error) {
	if id <= 0 {
		return models.ServiceResultDisputeSettings{}, ErrInvalidServiceSettings
	}
	return s.storage.GetResultDisputeSettings(ctx, id)
}

func (s *ServiceSettingsService) UpdateResultDisputeSettings(ctx context.Context, id int64, config *models.ServiceResultDisputeSettings) error {
	if id <= 0 || (config != nil && (config.ReturnStatusID <= 0 || config.DisputeTimeoutMinutes <= 0)) {
		return ErrInvalidServiceSettings
	}
	if config != nil {
		config.ServiceID = id
	}
	return s.storage.UpdateResultDisputeSettings(ctx, id, config)
}
