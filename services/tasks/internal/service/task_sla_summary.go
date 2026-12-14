package service

import (
	"context"
	"fmt"
	"strings"
	"time"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskService) GetSLASummary(ctx context.Context, actor string, filter models.TaskSLASummaryFilter) (models.TaskSLASummary, error) {
	if strings.TrimSpace(actor) == "" {
		return models.TaskSLASummary{}, ErrTaskApplicantRequired
	}
	if filter.ServiceID != nil && *filter.ServiceID <= 0 {
		return models.TaskSLASummary{}, fmt.Errorf("%w: service_id must be positive", ErrInvalidTask)
	}
	if filter.DirectionID != nil && *filter.DirectionID <= 0 {
		return models.TaskSLASummary{}, fmt.Errorf("%w: direction_id must be positive", ErrInvalidTask)
	}
	if filter.StatusID != nil && *filter.StatusID <= 0 {
		return models.TaskSLASummary{}, fmt.Errorf("%w: status_id must be positive", ErrInvalidTask)
	}
	if filter.PriorityID != nil && *filter.PriorityID <= 0 {
		return models.TaskSLASummary{}, fmt.Errorf("%w: priority_id must be positive", ErrInvalidTask)
	}
	if filter.CreatedFrom != nil && filter.CreatedBefore != nil && !filter.CreatedFrom.Before(*filter.CreatedBefore) {
		return models.TaskSLASummary{}, fmt.Errorf("%w: created_from must be before created_before", ErrInvalidTask)
	}
	return s.storage.GetSLASummary(ctx, actor, filter, time.Now().UTC())
}

func (s *TaskService) ListReportAssigneeIDs(ctx context.Context, actor, queueCode string, filter models.TaskSLASummaryFilter) ([]string, error) {
	return s.storage.ListReportAssigneeIDs(ctx, actor, queueCode, filter)
}
