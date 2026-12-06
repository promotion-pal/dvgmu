package storage

import (
	"context"
	"time"

	"dvgmu/tasks/internal/domain/models"
)

func (s *TaskStorage) GetSLASummary(ctx context.Context, actor string, filter models.TaskSLASummaryFilter, now time.Time) (models.TaskSLASummary, error) {
	visible := s.db.WithContext(ctx).Table("tasks").
		Select("tasks.sla_due_at, tasks.completed_at, tasks.result_submitted_at, tasks.created_at, tasks.first_response_at").
		Where("EXISTS (SELECT 1 FROM queue_view_access grants WHERE grants.queue_code = tasks.queue_id AND grants.user_uuid = ?)", actor)
	if filter.ServiceID != nil {
		visible = visible.Where("tasks.service_id = ?", *filter.ServiceID)
	}
	if filter.CreatedFrom != nil {
		visible = visible.Where("tasks.created_at >= ?", *filter.CreatedFrom)
	}
	if filter.CreatedBefore != nil {
		visible = visible.Where("tasks.created_at < ?", *filter.CreatedBefore)
	}

	var summary models.TaskSLASummary
	err := s.db.WithContext(ctx).Table("(?) AS visible_tasks", visible).Select(`
		COUNT(*) AS total_tasks,
		COUNT(*) FILTER (WHERE completed_at IS NULL AND sla_due_at > ?) AS open_in_time,
		COUNT(*) FILTER (WHERE completed_at IS NULL AND sla_due_at <= ?) AS open_overdue,
		COUNT(*) FILTER (WHERE completed_at IS NOT NULL AND COALESCE(result_submitted_at, completed_at) <= sla_due_at) AS completed_in_time,
		COUNT(*) FILTER (WHERE completed_at IS NOT NULL AND COALESCE(result_submitted_at, completed_at) > sla_due_at) AS completed_late,
		COUNT(*) FILTER (WHERE sla_due_at IS NULL) AS without_deadline,
		COUNT(*) FILTER (WHERE completed_at IS NOT NULL AND sla_due_at IS NULL) AS completed_without_deadline,
		COUNT(first_response_at) AS with_first_response,
		COUNT(*) FILTER (WHERE first_response_at IS NULL) AS without_first_response,
		AVG(GREATEST(TRUNC(EXTRACT(EPOCH FROM (first_response_at - created_at))), 0))
			FILTER (WHERE first_response_at IS NOT NULL) AS average_first_response_seconds`, now, now).
		Scan(&summary).Error
	return summary, err
}
