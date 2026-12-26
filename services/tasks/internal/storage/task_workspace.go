package storage

import (
	"context"
	"database/sql"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

type WorkspaceFilter struct {
	models.TaskListFilter
	Queue     string
	Overdue   bool
	DueBefore *time.Time
	Offset    int
}
type WorkspaceRow struct {
	models.TaskListItem             `gorm:"embedded"`
	QueueCode, QueueName, Applicant string
	Version                         int64
}
type WorkspacePage struct {
	Rows                            []WorkspaceRow `gorm:"-"`
	Total, Overdue, HighestPriority uint32
}

func visibleQueues(db *gorm.DB, actor string) *gorm.DB {
	return db.Table("tasks").Joins("JOIN queues ON queues.code=tasks.queue_id").
		Where("EXISTS (SELECT 1 FROM effective_queue_view_access v WHERE v.queue_code=tasks.queue_id AND v.user_uuid=?)", actor)
}

func dispatchQuery(db *gorm.DB, actor string) *gorm.DB {
	return visibleQueues(db, actor).Where("tasks.completed_at IS NULL AND tasks.assignee_uuid IS NULL").
		Where("EXISTS (SELECT 1 FROM effective_direction_access d WHERE d.direction_id=tasks.direction_id AND d.user_uuid=? AND d.role='assigner')", actor)
}

const workspaceOverdue = `NOT tasks.confidential AND tasks.completed_at IS NULL AND tasks.sla_due_at IS NOT NULL AND CASE WHEN tasks.certificate_ready_at IS NULL THEN tasks.sla_due_at <= transaction_timestamp() ELSE tasks.sla_due_at < tasks.certificate_ready_at END`
const highestPriority = `NOT tasks.confidential AND priorities.active AND priorities.sort_order=(SELECT max(sort_order) FROM priorities WHERE active) AND EXISTS (SELECT 1 FROM priorities p WHERE p.active AND p.sort_order < priorities.sort_order)`

func (s *TaskStorage) Workspace(ctx context.Context, actor string, f WorkspaceFilter, limit int, resolve func([]string) []string) (WorkspacePage, error) {
	var page WorkspacePage
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		query := filterTaskRows(tasksWithCatalog(dispatchQuery(tx, actor)), f.TaskListFilter)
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
		if f.Search != "" {
			var authors []string
			if err := query.Session(&gorm.Session{}).Where("NOT tasks.confidential").Distinct("tasks.author_id").Pluck("tasks.author_id", &authors).Error; err != nil {
				return err
			}
			matches := resolve(authors)
			query = query.Where("(strpos(lower(tasks.number),lower(?))>0 OR (NOT tasks.confidential AND (strpos(lower(tasks.title),lower(?))>0 OR tasks.author_id IN ?)))", f.Search, f.Search, matches)
		}
		if err := query.Session(&gorm.Session{}).Select("count(*) AS total, count(*) FILTER (WHERE " + workspaceOverdue + ") AS overdue, count(*) FILTER (WHERE " + highestPriority + ") AS highest_priority").Scan(&page).Error; err != nil {
			return err
		}
		err := query.Select(taskSummaryColumns + `, queues.code AS queue_code, queues.name AS queue_name, tasks.version,
 CASE WHEN NOT tasks.confidential THEN tasks.author_id ELSE '' END AS applicant`).
			Order("(" + workspaceOverdue + ") DESC, (" + highestPriority + ") DESC NULLS LAST, CASE WHEN NOT tasks.confidential THEN tasks.sla_due_at END ASC NULLS LAST, tasks.created_at ASC, tasks.uuid ASC").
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
