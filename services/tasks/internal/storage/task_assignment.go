package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrTaskVersionConflict         = errors.New("task version changed")
	ErrTaskAlreadyAssigned         = errors.New("task already has an executor")
	ErrAssigneeIneligible          = errors.New("user is not an eligible executor for this direction")
	ErrTaskReassignmentUnavailable = errors.New("reassignment requires an open task in a queue and a different executor")
)

func (s *TaskStorage) ListAssignmentRoster(ctx context.Context, taskUUID, actorID, after string, limit int) ([]string, error) {
	var users []string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		task, err := assignmentTask(tx, taskUUID, actorID, false)
		if err != nil {
			return err
		}
		query := tx.Table("effective_direction_access").Where("direction_id = ? AND role = ?", task.WorkDirection(), models.DirectionExecutor)
		query = query.Where("task_stage_allows(?, user_uuid)", task.ID)
		if task.Confidential {
			query = query.Where("user_uuid <> ?", actorID)
			if task.AssigneeUUID != nil {
				query = query.Where("user_uuid <> ?", *task.AssigneeUUID)
			}
		}
		if after != "" {
			query = query.Where("user_uuid > ?", after)
		}
		return query.Order("user_uuid ASC").Limit(limit).Pluck("user_uuid", &users).Error
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return users, err
}

func (s *TaskStorage) Assign(ctx context.Context, taskUUID, actorID, assigneeID string, expectedVersion int64, replaceExisting bool, reason string, requireActiveUser func(context.Context, string) error) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, err := assignmentTask(tx, taskUUID, actorID, true)
		if err != nil {
			return err
		}
		if current.Version != expectedVersion {
			return ErrTaskVersionConflict
		}
		if current.Confidential && actorID == assigneeID {
			return ErrAssigneeIneligible
		}
		if current.CompletedAt != nil {
			return ErrTaskReassignmentUnavailable
		}
		if replaceExisting {
			if current.AssigneeUUID == nil || *current.AssigneeUUID == assigneeID {
				return ErrTaskReassignmentUnavailable
			}
		} else if current.AssigneeUUID != nil {
			return ErrTaskAlreadyAssigned
		}
		if err := directionGrant(tx, current.WorkDirection(), models.DirectionExecutor, assigneeID, true); err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrAssigneeIneligible
			}
			return err
		}
		if ok, err := stageAllows(tx, current.ID, assigneeID); err != nil {
			return err
		} else if !ok {
			return ErrAssigneeIneligible
		}
		if err := requireActiveUser(ctx, assigneeID); err != nil {
			return err
		}

		now := time.Now().UTC()
		kind := "assigned"
		if replaceExisting {
			kind = "reassigned"
		}
		data, err := json.Marshal(struct {
			AssigneeUUID         string  `json:"assignee_uuid"`
			PreviousAssigneeUUID *string `json:"previous_assignee_uuid,omitempty"`
			Reason               string  `json:"reason,omitempty"`
		}{AssigneeUUID: assigneeID, PreviousAssigneeUUID: current.AssigneeUUID, Reason: reason})
		if err != nil {
			return err
		}
		current.AssigneeUUID = &assigneeID
		current.Version++
		current.UpdatedAt = now
		if err := tx.Model(&current).Updates(map[string]any{
			"assignee_uuid": assigneeID, "version": current.Version, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		event := models.TaskEvent{TaskID: current.ID, Kind: kind, ActorID: &actorID, Data: string(data), CreatedAt: now}
		if err := tx.Create(&event).Error; err != nil {
			return err
		}
		task = current
		return nil
	})
	return task, err
}

func assignmentTask(tx *gorm.DB, taskUUID, actorID string, lock bool) (models.Task, error) {
	var task models.Task
	query := tx.Select("id", "confidential", "service_id", "direction_id", "stage_direction_id", "assignee_uuid", "version", "queue_id", "completed_at").
		Where("uuid = ? AND direction_id IS NOT NULL", taskUUID)
	if lock {
		query = query.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	if err := query.Take(&task).Error; err != nil {
		return task, err
	}
	if task.QueueID == nil {
		return task, ErrQueueViewAccessDenied
	}
	if err := requireTaskQueueView(tx, *task.QueueID, actorID, lock); err != nil {
		return task, err
	}
	return task, directionGrant(tx, task.WorkDirection(), models.DirectionAssigner, actorID, lock)
}

func directionGrant(tx *gorm.DB, directionID int64, role models.DirectionAccessRole, userID string, lock bool) error {
	query := tx.Where("direction_id = ? AND role = ? AND user_uuid = ?", directionID, role, userID)
	if lock {
		query = query.Clauses(clause.Locking{Strength: "SHARE"})
	}
	err := query.Where("expires_at IS NULL OR expires_at > now()").Take(&models.DirectionAccess{}).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = tx.Table("effective_direction_access").Where("direction_id = ? AND role = ? AND user_uuid = ?", directionID, role, userID).Take(&models.DirectionAccess{}).Error
	}
	return err
}

// Never include confidential tasks, even in aggregate workload.
func (s *TaskStorage) VisibleWorkload(ctx context.Context, actor string, users []string) (map[string]uint32, error) {
	counts := make(map[string]uint32)
	if len(users) == 0 {
		return counts, nil
	}
	var rows []struct {
		AssigneeUUID string
		Total        uint32
	}
	err := visibleQueues(s.db.WithContext(ctx), actor).
		Where("tasks.completed_at IS NULL AND NOT tasks.confidential AND tasks.assignee_uuid IN ?", users).
		Select("tasks.assignee_uuid, count(*) AS total").Group("tasks.assignee_uuid").Scan(&rows).Error
	for _, row := range rows {
		counts[row.AssigneeUUID] = row.Total
	}
	return counts, err
}
