package storage

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrTaskScheduleAccessDenied = errors.New("direction access for this schedule change is required")
	ErrTaskScheduleUnavailable  = errors.New("only an open task in a queue can be rescheduled")
	ErrTaskPriorityUnavailable  = errors.New("priority must exist and be active")
)

func (s *TaskStorage) UpdateSchedule(ctx context.Context, actor, uuid string, version int64, priorityID *int64, dueAt *time.Time) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("uuid = ? AND NOT confidential", uuid).Clauses(clause.Locking{Strength: "UPDATE"}).Take(&task).Error; err != nil {
			return err
		}
		if task.QueueID == nil || task.DirectionID == nil {
			return ErrTaskScheduleAccessDenied
		}
		if err := requireTaskQueueView(tx, *task.QueueID, actor, true); err != nil {
			return err
		}

		role, kind := models.DirectionDeadlineEditor, "deadline_changed"
		if priorityID != nil {
			role, kind = models.DirectionPriorityEditor, "priority_changed"
		}
		if err := directionGrant(tx, task.WorkDirection(), role, actor, true); err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTaskScheduleAccessDenied
			}
			return err
		}
		if task.Version != version {
			return ErrTaskVersionConflict
		}
		if task.CompletedAt != nil {
			return ErrTaskScheduleUnavailable
		}

		var payload models.TaskScheduleHistoryData
		changes := make(map[string]any)
		if priorityID != nil {
			if task.PriorityID != nil && *task.PriorityID == *priorityID {
				return nil
			}
			var priority models.Priority
			err := tx.Select("id").Where("active").Clauses(clause.Locking{Strength: "SHARE"}).Take(&priority, *priorityID).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTaskPriorityUnavailable
			}
			if err != nil {
				return err
			}
			payload.PreviousPriorityID, payload.PriorityID = task.PriorityID, priorityID
			task.PriorityID, changes["priority_id"] = priorityID, *priorityID
		} else {
			if task.SLADueAt == nil && dueAt == nil || task.SLADueAt != nil && dueAt != nil && task.SLADueAt.Equal(*dueAt) {
				return nil
			}
			payload.PreviousDueAt, payload.DueAt = task.SLADueAt, dueAt
			task.SLADueAt, changes["sla_due_at"] = dueAt, dueAt
		}

		data, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		task.Version++
		task.UpdatedAt = now
		changes["version"], changes["updated_at"] = task.Version, now
		if err := tx.Model(&task).Updates(changes).Error; err != nil {
			return err
		}
		return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: kind, ActorID: &actor, Data: string(data), CreatedAt: now}).Error
	})
	return task, err
}
