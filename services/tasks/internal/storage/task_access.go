package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

// An assignment survives revocation. Check its own direction on every read and change.
const assignedExecutor = `(tasks.assignee_uuid = ? AND EXISTS (
 SELECT 1 FROM effective_direction_access executor
 WHERE executor.direction_id = COALESCE(tasks.stage_direction_id,tasks.direction_id)
 AND executor.user_uuid = tasks.assignee_uuid AND executor.role = 'executor' AND task_stage_allows(tasks.id,tasks.assignee_uuid)
))`

type TaskAccess struct {
	CanViewRegistry, CanExportRegistry bool
	CanDispatch                        bool
	CanExecute                         bool
	CanViewQueues                      bool
}

func taskAccess(db *gorm.DB, actor string) (TaskAccess, error) {
	var rights TaskAccess
	err := db.Raw(`SELECT
 EXISTS (SELECT 1 FROM effective_direction_access WHERE user_uuid = ? AND role = ?) AS can_execute,
 EXISTS (SELECT 1 FROM effective_queue_view_access WHERE user_uuid = ?) AS can_view_queues,
 EXISTS (SELECT 1 FROM effective_direction_access WHERE user_uuid = ? AND role='assigner') AS can_dispatch,
 EXISTS (SELECT 1 FROM effective_direction_access WHERE user_uuid=? AND role='registry_reader') AS can_view_registry,
 EXISTS (SELECT 1 FROM effective_direction_access r JOIN effective_direction_access e USING(user_uuid,direction_id)
  WHERE r.user_uuid=? AND r.role='registry_reader' AND e.role='registry_export') AS can_export_registry`,
		actor, models.DirectionExecutor, actor, actor, actor, actor).Scan(&rights).Error
	return rights, err
}

func (s *TaskStorage) Access(ctx context.Context, actor string) (TaskAccess, error) {
	return taskAccess(s.db.WithContext(ctx), actor)
}

const confidentialTitle = "Конфиденциальное обращение"

// A queue is only a dispatch surface. Full details are served separately
// through GetMine and GetAssigned, even for users with multiple roles.
func dispatchable(query *gorm.DB, actor string) *gorm.DB {
	return query.Where(`(NOT tasks.confidential OR (tasks.completed_at IS NULL AND EXISTS (
 SELECT 1 FROM effective_direction_access d WHERE d.direction_id=COALESCE(tasks.stage_direction_id,tasks.direction_id)
 AND d.user_uuid=? AND d.role='assigner')))`, actor)
}

func dispatchSummary(item models.TaskListItem) models.TaskListItem {
	return models.TaskListItem{Confidential: true, UUID: item.UUID, Number: item.Number, Title: confidentialTitle, CreatedAt: item.CreatedAt}
}

func stageAllows(tx *gorm.DB, taskID int64, user string) (bool, error) {
	var allowed bool
	err := tx.Raw("SELECT task_stage_allows(?,?::uuid)", taskID, user).Scan(&allowed).Error
	return allowed, err
}

type WorkspaceCounts struct {
	Active, Completed, Assigned, Reviews, Dispatch int64
}

// Use the task's own route snapshot and latest submission, just as on the detail page.
const currentWorkflowStage = `SELECT 1 FROM task_workflows wf
 CROSS JOIN LATERAL jsonb_array_elements(wf.stages) stage
 LEFT JOIN LATERAL (
  SELECT return_reason, accepted_at FROM task_reports
  WHERE task_id=wf.task_id AND stage_code=wf.stage_code ORDER BY id DESC LIMIT 1
 ) report ON true
 WHERE wf.task_id=tasks.id AND stage->>'code'=wf.stage_code
 AND stage->>'queue_code'=tasks.queue_id AND stage->>'status_id'=tasks.status_id::text`

const pendingStageReview = noPendingClarification + " AND " + noPendingResultReview + ` AND EXISTS (
 ` + currentWorkflowStage + ` AND (stage->>'report_required' IS DISTINCT FROM 'true'
 OR (report.return_reason='' AND report.accepted_at IS NULL)))`

func (s *TaskStorage) WorkspaceCounts(ctx context.Context, actor string, include, executor, dispatch bool) (WorkspaceCounts, error) {
	var counts WorkspaceCounts
	if include {
		if err := s.myTasksQuery(ctx, actor).Select("count(*) FILTER (WHERE completed_at IS NULL) AS active, count(completed_at) AS completed").Scan(&counts).Error; err != nil {
			return counts, err
		}
	}
	if err := s.pendingReviews(ctx, actor).Count(&counts.Reviews).Error; err != nil {
		return counts, err
	}
	if include && dispatch {
		if err := dispatchQuery(s.db.WithContext(ctx), actor).Count(&counts.Dispatch).Error; err != nil {
			return counts, err
		}
	}
	if executor {
		var stages struct{ Assigned, Reviews int64 }
		if err := s.assignedTasksQuery(ctx, actor).Where("tasks.completed_at IS NULL").
			Select("count(*) AS assigned, count(*) FILTER (WHERE " + pendingStageReview + ") AS reviews").
			Scan(&stages).Error; err != nil {
			return counts, err
		}
		counts.Assigned = stages.Assigned
		counts.Reviews += stages.Reviews
	}
	return counts, nil
}
