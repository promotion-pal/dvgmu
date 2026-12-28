package storage

import (
	"context"
	"database/sql"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

type WorkspaceFilter struct {
	Registry, Export bool
	State            string
	MatchAssignees   func([]string) ([]string, error)
	Archive          bool
	Participation    string
	models.TaskListFilter
	Queue     string
	Overdue   bool
	DueBefore *time.Time
	Offset    int
}
type WorkspaceRow struct {
	Stage, ApplicantDepartment      string
	MyAction                        string
	ActedAt                         time.Time
	AssignedToMe                    bool
	models.TaskListItem             `gorm:"embedded"`
	QueueCode, QueueName, Applicant string
	Version                         int64
}
type WorkspacePage struct {
	Completed, Unassigned, InProgress uint32
	Rows                              []WorkspaceRow `gorm:"-"`
	Total, Overdue, HighestPriority   uint32
}

func visibleQueues(db *gorm.DB, actor string) *gorm.DB {
	return db.Table("tasks").Joins("JOIN queues ON queues.code=tasks.queue_id").
		Where("EXISTS (SELECT 1 FROM effective_queue_view_access v WHERE v.queue_code=tasks.queue_id AND v.user_uuid=?)", actor)
}

func dispatchQuery(db *gorm.DB, actor string) *gorm.DB {
	return visibleQueues(db, actor).Where("tasks.completed_at IS NULL AND tasks.assignee_uuid IS NULL").
		Where("EXISTS (SELECT 1 FROM effective_direction_access d WHERE d.direction_id=COALESCE(tasks.stage_direction_id,tasks.direction_id) AND d.user_uuid=? AND d.role='assigner')", actor)
}

const workspaceOverdue = "NOT tasks.confidential AND " + taskOverdue
const taskOverdue = `tasks.completed_at IS NULL AND tasks.sla_due_at IS NOT NULL AND CASE WHEN tasks.certificate_ready_at IS NULL THEN tasks.sla_due_at <= transaction_timestamp() ELSE tasks.sla_due_at < tasks.certificate_ready_at END`
const highestPriority = `NOT tasks.confidential AND priorities.active AND priorities.sort_order=(SELECT max(sort_order) FROM priorities WHERE active) AND EXISTS (SELECT 1 FROM priorities p WHERE p.active AND p.sort_order < priorities.sort_order)`

func (s *TaskStorage) Workspace(ctx context.Context, actor string, f WorkspaceFilter, limit int, resolve func([]string) []string) (WorkspacePage, error) {
	var page WorkspacePage
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if f.Archive {
			return archiveRows(tx, actor, f, limit, resolve, &page)
		}
		base := dispatchQuery(tx, actor)
		if f.Registry {
			base = visibleQueues(tx, actor).Where("NOT tasks.confidential").
				Where("EXISTS (SELECT 1 FROM effective_direction_access r WHERE r.user_uuid=? AND r.direction_id=tasks.direction_id AND r.role='registry_reader')", actor)
			if f.Export {
				base = base.Where("EXISTS (SELECT 1 FROM effective_direction_access e WHERE e.user_uuid=? AND e.direction_id=tasks.direction_id AND e.role='registry_export')", actor)
			}
			switch f.State {
			case "completed":
				base = base.Where("tasks.completed_at IS NOT NULL")
			case "open":
				base = base.Where("tasks.completed_at IS NULL AND tasks.assignee_uuid IS NOT NULL")
			case "unassigned":
				base = base.Where("tasks.completed_at IS NULL AND tasks.assignee_uuid IS NULL")
			}
		}
		query := filterTaskRows(tasksWithCatalog(base), f.TaskListFilter)
		if f.Queue != "" {
			query = query.Where("tasks.queue_id=?", f.Queue)
		}
		if f.DirectionID != nil || f.ServiceID != nil || f.PriorityID != nil || f.StatusID != nil || f.DueBefore != nil {
			query = query.Where("NOT tasks.confidential")
		}
		if f.Overdue {
			query = query.Where(workspaceOverdue)
		}
		if f.DueBefore != nil {
			query = query.Where("tasks.sla_due_at < ?", *f.DueBefore)
		}
		if f.Registry && f.MatchAssignees != nil {
			var ids []string
			if err := query.Session(&gorm.Session{}).Where("tasks.assignee_uuid IS NOT NULL").Distinct("tasks.assignee_uuid").Pluck("tasks.assignee_uuid", &ids).Error; err != nil {
				return err
			}
			matches, err := f.MatchAssignees(ids)
			if err != nil {
				return err
			}
			query = query.Where("tasks.assignee_uuid IN ?", matches)
		}
		query, err := searchWorkspace(query, f, resolve)
		if err != nil {
			return err
		}
		if err := query.Session(&gorm.Session{}).Select(`count(*) AS total, count(tasks.completed_at) AS completed,
 count(*) FILTER (WHERE tasks.completed_at IS NULL AND tasks.assignee_uuid IS NULL) AS unassigned,
 count(*) FILTER (WHERE tasks.completed_at IS NULL AND tasks.assignee_uuid IS NOT NULL) AS in_progress,
 count(*) FILTER (WHERE ` + workspaceOverdue + ") AS overdue, count(*) FILTER (WHERE " + highestPriority + ") AS highest_priority").Scan(&page).Error; err != nil {
			return err
		}
		extra := ""
		order := "(" + workspaceOverdue + ") DESC, (" + highestPriority + ") DESC NULLS LAST, CASE WHEN NOT tasks.confidential THEN tasks.sla_due_at END ASC NULLS LAST, tasks.created_at ASC, tasks.uuid ASC"
		if f.Registry {
			extra = `,tasks.author_department_id_at_creation AS applicant_department,
 (SELECT stage->>'name' FROM task_workflows wf CROSS JOIN LATERAL jsonb_array_elements(wf.stages) stage
 WHERE wf.task_id=tasks.id AND stage->>'code'=wf.stage_code LIMIT 1) AS stage`
			order = "tasks.created_at DESC,tasks.uuid DESC"
		}
		err = query.Select(taskSummaryColumns + extra + `, queues.code AS queue_code, queues.name AS queue_name, tasks.version,
 CASE WHEN NOT tasks.confidential THEN tasks.author_id ELSE '' END AS applicant`).
			Order(order).
			Limit(limit).Offset(f.Offset).Find(&page.Rows).Error
		if err != nil {
			return err
		}
		for i := range page.Rows {
			row := &page.Rows[i]
			if row.Confidential {
				row.TaskListItem = dispatchSummary(row.TaskListItem)
			}
		}
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return page, err
}

// Apply the current assignment boundary before considering earlier work.
const workGroup = `CASE
 WHEN NOT (` + noPendingClarification + `) THEN 'waiting'
 WHEN NOT (` + noPendingResultReview + `) THEN 'review'
 ELSE COALESCE((SELECT CASE
 WHEN e.kind IN ('result_returned','result_disputed') THEN 'returned'
 WHEN e.kind IN ('assigned','reassigned','stage_advanced','transferred') THEN 'new'
 ELSE 'working' END
 FROM task_events e WHERE e.task_id=tasks.id AND e.kind IN ('assigned','reassigned','stage_advanced','transferred','started','result_returned','result_disputed','clarification_answered') ORDER BY e.id DESC LIMIT 1),'new') END`

func activeAssigned(query *gorm.DB, f models.TaskListFilter) *gorm.DB {
	query = query.Where("tasks.completed_at IS NULL")
	if f.DueBefore != nil {
		query = query.Where("tasks.sla_due_at < ?", *f.DueBefore)
	}
	if f.OverdueOnly {
		query = query.Where(taskOverdue)
	}
	return query
}
func (s *TaskStorage) WorkGroups(ctx context.Context, actor string, f models.TaskListFilter) (map[string]uint32, error) {
	query := activeAssigned(filterTaskRows(s.assignedTasksQuery(ctx, actor), f), f)
	var rows []struct {
		WorkGroup string
		Total     uint32
	}
	err := query.Select(workGroup + " AS work_group, count(*) AS total").Group("work_group").Scan(&rows).Error
	counts := map[string]uint32{}
	for _, r := range rows {
		counts[r.WorkGroup] = r.Total
		counts["open"] += r.Total
	}
	return counts, err
}

func searchWorkspace(query *gorm.DB, f WorkspaceFilter, resolve func([]string) []string) (*gorm.DB, error) {
	if f.Search != "" {
		var authors []string
		if err := query.Session(&gorm.Session{}).Where("NOT tasks.confidential").Distinct("tasks.author_id").Pluck("tasks.author_id", &authors).Error; err != nil {
			return nil, err
		}
		matches := resolve(authors)
		query = query.Where("(strpos(lower(tasks.number),lower(?))>0 OR (NOT tasks.confidential AND (strpos(lower(tasks.title),lower(?))>0 OR tasks.author_id IN ?)))", f.Search, f.Search, matches)
	}

	return query, nil
}

// Participation never grants read access. Only the current executor or a
// viewer of the current non-confidential queue can follow the link.
func archiveRows(tx *gorm.DB, actor string, f WorkspaceFilter, limit int, resolve func([]string) []string, page *WorkspacePage) error {
	actions := tx.Table("task_events e").Where("e.actor_id=? AND NOT e.internal", actor)
	kinds := []string{"completed", "result_submitted", "transferred", "reassigned", "stage_advanced", "result_accepted", "result_returned"}
	switch f.Participation {
	case "done":
		kinds = kinds[:2]
	case "sent":
		kinds = kinds[2:5]
	case "review":
		kinds = kinds[5:]
	}
	actions = actions.Where("e.kind IN ?", kinds)
	if f.CreatedFrom != nil {
		actions = actions.Where("e.created_at>=?", *f.CreatedFrom)
	}
	if f.CreatedBefore != nil {
		actions = actions.Where("e.created_at<?", *f.CreatedBefore)
	}
	actions = actions.Select("DISTINCT ON (e.task_id) e.task_id,e.kind,e.created_at").Order("e.task_id,e.created_at DESC,e.id DESC")
	// Keep the actor's own event when access is lost. Join all task data
	// (including searchable and filterable columns) only with current access.
	query := tx.Table("(?) AS activity", actions).
		Joins(`LEFT JOIN tasks ON tasks.id=activity.task_id AND (`+assignedExecutor+` OR
			(NOT tasks.confidential AND EXISTS (SELECT 1 FROM effective_queue_view_access q
			WHERE q.queue_code=tasks.queue_id AND q.user_uuid=?)))`, actor, actor).
		Joins("LEFT JOIN queues ON queues.code=tasks.queue_id").
		Where(`(activity.kind NOT IN ('result_returned','result_accepted') OR EXISTS
			(SELECT 1 FROM tasks t WHERE t.id=activity.task_id AND t.author_id<>?))`, actor)
	f.CreatedFrom, f.CreatedBefore = nil, nil
	query = filterTaskRows(tasksWithCatalog(query), f.TaskListFilter)
	query, err := searchWorkspace(query, f, resolve)
	if err != nil {
		return err
	}
	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return err
	}
	page.Total = uint32(total)
	return query.Select(taskSummaryColumns+`, activity.kind AS my_action, activity.created_at AS acted_at, `+assignedExecutor+` AS assigned_to_me,
 CASE WHEN NOT tasks.confidential THEN tasks.author_id ELSE '' END AS applicant,
 tasks.queue_id AS queue_code, queues.name AS queue_name, left(tasks.result,200) AS result_excerpt`, actor).
		Order("activity.created_at DESC,activity.task_id DESC").Offset(f.Offset).Limit(limit).Find(&page.Rows).Error
}
