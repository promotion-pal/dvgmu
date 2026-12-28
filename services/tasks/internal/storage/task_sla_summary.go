package storage

import (
	"context"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

func (s *TaskStorage) GetSLASummary(ctx context.Context, actor string, filter models.TaskSLASummaryFilter, now time.Time) (models.TaskSLASummary, error) {
	visible := filterReportDates(s.reportTasks(ctx, actor, filter), filter).
		Select("tasks.certificate_ready_at, tasks.sla_due_at, tasks.completed_at, tasks.result_submitted_at, tasks.created_at, tasks.first_response_at")

	var summary models.TaskSLASummary
	err := s.db.WithContext(ctx).Table("(?) AS visible_tasks", visible).Select(`
		COUNT(*) AS total_tasks,
		COUNT(*) FILTER (WHERE completed_at IS NULL AND CASE WHEN certificate_ready_at IS NULL THEN sla_due_at > ? ELSE sla_due_at >= certificate_ready_at END) AS open_in_time,
		COUNT(*) FILTER (WHERE completed_at IS NULL AND CASE WHEN certificate_ready_at IS NULL THEN sla_due_at <= ? ELSE sla_due_at < certificate_ready_at END) AS open_overdue,
		COUNT(*) FILTER (WHERE completed_at IS NOT NULL AND COALESCE(result_submitted_at, completed_at) <= sla_due_at) AS completed_in_time,
		COUNT(*) FILTER (WHERE completed_at IS NOT NULL AND COALESCE(result_submitted_at, completed_at) > sla_due_at) AS completed_late,
		COUNT(*) FILTER (WHERE sla_due_at IS NULL) AS without_deadline,
		COUNT(*) FILTER (WHERE completed_at IS NOT NULL AND sla_due_at IS NULL) AS completed_without_deadline,
		COUNT(first_response_at) AS with_first_response,
		COUNT(*) FILTER (WHERE first_response_at IS NULL) AS without_first_response,
		AVG(GREATEST(TRUNC(EXTRACT(EPOCH FROM (first_response_at - created_at))), 0))
			FILTER (WHERE first_response_at IS NOT NULL) AS average_first_response_seconds`, now, now).
		Scan(&summary).Error
	if err != nil {
		return summary, err
	}
	summary.Activity, err = s.getTaskActivity(ctx, actor, filter)
	if err != nil {
		return summary, err
	}
	summary.Queues, err = s.getTaskQueueSummary(ctx, actor, filter, now)
	if err != nil {
		return summary, err
	}
	summary.Assignees, err = s.getTaskAssigneeSummary(ctx, actor, filter)
	return summary, err
}

func (s *TaskStorage) reportTasks(ctx context.Context, actor string, filter models.TaskSLASummaryFilter) *gorm.DB {
	query := s.db.WithContext(ctx).Table("tasks").Where("NOT tasks.confidential").
		Where("EXISTS (SELECT 1 FROM effective_queue_view_access grants WHERE grants.queue_code = tasks.queue_id AND grants.user_uuid = ?)", actor)
	if filter.ServiceID != nil {
		query = query.Where("tasks.service_id = ?", *filter.ServiceID)
	}
	if filter.DirectionID != nil {
		query = query.Where("tasks.direction_id = ?", *filter.DirectionID)
	}
	if filter.StatusID != nil {
		query = query.Where("tasks.status_id = ?", *filter.StatusID)
	}
	if filter.PriorityID != nil {
		query = query.Where("tasks.priority_id = ?", *filter.PriorityID)
	}
	return filterTaskDepartments(query, filter.AssigneeIDs, filter.ApplicantDepartmentID)
}

func (s *TaskStorage) getTaskActivity(ctx context.Context, actor string, filter models.TaskSLASummaryFilter) ([]models.TaskActivityPeriod, error) {
	visible := s.reportTasks(ctx, actor, filter).Select("tasks.id, tasks.created_at")
	received := s.db.WithContext(ctx).Table("visible_tasks").
		Select("created_at AS occurred_at, 'registered' AS kind, NULL::text AS rating")
	events := reportEvents(s.db.WithContext(ctx), filter).
		Joins("JOIN visible_tasks ON visible_tasks.id = events.task_id").
		Select("events.created_at AS occurred_at, events.kind, events.data->>'rating' AS rating")

	if filter.CreatedFrom != nil {
		received = received.Where("created_at >= ?", *filter.CreatedFrom)
	}
	if filter.CreatedBefore != nil {
		received = received.Where("created_at < ?", *filter.CreatedBefore)
	}

	var activity []models.TaskActivityPeriod
	err := s.db.WithContext(ctx).Raw(`
		WITH visible_tasks AS (?),
		activity AS (
			SELECT date_trunc(?, occurred_at AT TIME ZONE 'UTC') AS bucket, kind, rating
			FROM (? UNION ALL ?) AS entries
		)
		SELECT to_char(bucket, 'YYYY-MM-DD') AS date,
			COUNT(*) FILTER (WHERE kind = 'registered') AS received,
			COUNT(*) FILTER (WHERE kind IN ('completed', 'result_accepted', 'result_auto_closed')) AS completed,
			COUNT(*) FILTER (WHERE kind = 'result_rated' AND rating = '1') AS rating_one,
			COUNT(*) FILTER (WHERE kind = 'result_rated' AND rating = '2') AS rating_two,
			COUNT(*) FILTER (WHERE kind = 'result_rated' AND rating = '3') AS rating_three,
			COUNT(*) FILTER (WHERE kind = 'result_rated' AND rating = '4') AS rating_four,
			COUNT(*) FILTER (WHERE kind = 'result_rated' AND rating = '5') AS rating_five,
			COUNT(*) FILTER (WHERE kind = 'result_returned') AS returns,
			COUNT(*) FILTER (WHERE kind = 'result_disputed') AS disputes
		FROM activity GROUP BY bucket ORDER BY bucket`, visible, filter.ActivityInterval(), received, events).Scan(&activity).Error
	return activity, err
}

func reportEvents(db *gorm.DB, filter models.TaskSLASummaryFilter) *gorm.DB {
	events := db.Table("task_events AS events").
		Where("events.kind IN ?", []string{"completed", "result_accepted", "result_auto_closed", "result_returned", "result_disputed", "result_rated"})
	if filter.CreatedFrom != nil {
		events = events.Where("events.created_at >= ?", *filter.CreatedFrom)
	}
	if filter.CreatedBefore != nil {
		events = events.Where("events.created_at < ?", *filter.CreatedBefore)
	}
	return events
}

func filterReportDates(query *gorm.DB, filter models.TaskSLASummaryFilter) *gorm.DB {
	if filter.CreatedFrom != nil {
		query = query.Where("tasks.created_at >= ?", *filter.CreatedFrom)
	}
	if filter.CreatedBefore != nil {
		query = query.Where("tasks.created_at < ?", *filter.CreatedBefore)
	}
	return query
}

func (s *TaskStorage) getTaskQueueSummary(ctx context.Context, actor string, filter models.TaskSLASummaryFilter, now time.Time) ([]models.TaskQueueSummary, error) {
	open := filterReportDates(s.reportTasks(ctx, actor, filter), filter).
		Select("tasks.queue_id, tasks.assignee_uuid, tasks.certificate_ready_at, tasks.sla_due_at").
		Where("tasks.completed_at IS NULL")

	var queues []models.TaskQueueSummary
	err := s.db.WithContext(ctx).Table("queues").
		Joins("JOIN effective_queue_view_access grants ON grants.queue_code = queues.code AND grants.user_uuid = ?", actor).
		Joins("LEFT JOIN (?) AS open_tasks ON open_tasks.queue_id = queues.code", open).
		Select(`queues.code AS queue_code, queues.name AS queue_name,
			COUNT(open_tasks.queue_id) AS open,
			COUNT(open_tasks.queue_id) FILTER (WHERE open_tasks.assignee_uuid IS NULL) AS unassigned,
			COUNT(open_tasks.queue_id) FILTER (WHERE CASE WHEN open_tasks.certificate_ready_at IS NULL THEN open_tasks.sla_due_at <= ? ELSE open_tasks.sla_due_at < open_tasks.certificate_ready_at END) AS overdue`, now).
		Group("queues.code, queues.name").Order("overdue DESC, open DESC, queues.name, queues.code").
		Scan(&queues).Error
	return queues, err
}

func (s *TaskStorage) getTaskAssigneeSummary(ctx context.Context, actor string, filter models.TaskSLASummaryFilter) ([]models.TaskAssigneeSummary, error) {
	var assignees []models.TaskAssigneeSummary
	err := filterReportDates(s.reportTasks(ctx, actor, filter), filter).
		Where("tasks.assignee_uuid IS NOT NULL").
		Select(`tasks.assignee_uuid AS assignee_id,
			COUNT(*) FILTER (WHERE tasks.completed_at IS NULL) AS open,
			COUNT(tasks.completed_at) AS completed,
			COALESCE(SUM(GREATEST(EXTRACT(EPOCH FROM (COALESCE(tasks.certificate_ready_at, tasks.completed_at) - tasks.created_at)), 0))
				FILTER (WHERE tasks.completed_at IS NOT NULL), 0) AS completion_seconds,
			COUNT(*) FILTER (WHERE tasks.completed_at IS NOT NULL AND tasks.sla_due_at IS NOT NULL) AS completed_with_sla,
			COUNT(*) FILTER (WHERE tasks.completed_at IS NOT NULL
				AND COALESCE(tasks.result_submitted_at, tasks.completed_at) <= tasks.sla_due_at) AS completed_on_time,
			COUNT(tasks.result_rating) AS ratings,
			COALESCE(SUM(tasks.result_rating), 0) AS rating_sum`).
		Group("tasks.assignee_uuid").Order("tasks.assignee_uuid").Scan(&assignees).Error
	return assignees, err
}

func (s *TaskStorage) ListReportAssigneeIDs(ctx context.Context, actor, queueCode string, filter models.TaskSLASummaryFilter) ([]string, error) {
	query := s.reportTasks(ctx, actor, filter).Where("tasks.assignee_uuid IS NOT NULL")
	if queueCode != "" {
		query = filterReportDates(query, filter).Where("tasks.queue_id = ?", queueCode)
	} else if filter.CreatedFrom != nil || filter.CreatedBefore != nil {
		created := filterReportDates(s.db.WithContext(ctx), filter)
		events := reportEvents(s.db.WithContext(ctx), filter).Select("1").Where("events.task_id = tasks.id")
		query = query.Where(created.Or("EXISTS (?)", events))
	}
	var ids []string
	err := query.Distinct().Pluck("tasks.assignee_uuid", &ids).Error
	return ids, err
}

func filterTaskDepartments(query *gorm.DB, ids []string, applicantDepartmentID *string) *gorm.DB {
	if applicantDepartmentID != nil {
		query = query.Where("COALESCE(tasks.author_department_id_at_creation, '') = ?", *applicantDepartmentID)
	}
	if ids == nil {
		return query
	}
	if len(ids) == 0 {
		return query.Where("FALSE")
	}
	return query.Where("tasks.assignee_uuid IN ?", ids)
}
