package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) ListClarifications(ctx context.Context, actor, uuid string, after int64) ([]models.TaskClarification, int64, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return nil, 0, err
	}
	if after < 0 {
		return nil, 0, fmt.Errorf("%w: after_id must be non-negative", ErrInvalidTask)
	}
	const pageSize = 50
	rows, err := s.storage.ListClarifications(ctx, actor, id, after, pageSize+1)
	if err != nil {
		return nil, 0, err
	}
	if len(rows) > pageSize {
		return rows[:pageSize], rows[pageSize-1].ID, nil
	}
	return rows, 0, nil
}

func (s *TaskService) ChangeClarification(ctx context.Context, actor, uuid string, version, clarificationID int64, text string) (models.Task, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return models.Task{}, err
	}
	text = strings.TrimSpace(text)
	if version <= 0 || clarificationID < 0 || text == "" || strings.ContainsRune(text, 0) || utf8.RuneCountInString(text) > 4000 {
		return models.Task{}, fmt.Errorf("%w: provide a positive version and text between 1 and 4000 characters", ErrInvalidTask)
	}
	return s.storage.ChangeClarification(ctx, actor, id, version, clarificationID, text)
}

func (s *ServiceSettingsService) GetClarificationTransition(ctx context.Context, id int64) (models.ServiceClarificationTransition, error) {
	if id <= 0 {
		return models.ServiceClarificationTransition{}, ErrInvalidServiceSettings
	}
	return s.storage.GetClarificationTransition(ctx, id)
}

func (s *ServiceSettingsService) UpdateClarificationTransition(ctx context.Context, id int64, rule *models.ServiceClarificationTransition) error {
	if id <= 0 || (rule != nil && (rule.FromStatusID <= 0 || rule.WaitingStatusID <= 0 || rule.FromStatusID == rule.WaitingStatusID)) {
		return ErrInvalidServiceSettings
	}
	if rule != nil {
		rule.ServiceID = id
	}
	return s.storage.UpdateClarificationTransition(ctx, id, rule)
}
