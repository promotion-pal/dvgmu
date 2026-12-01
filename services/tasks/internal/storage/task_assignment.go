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
	ErrTaskVersionConflict = errors.New("task version changed")
	ErrTaskAlreadyAssigned = errors.New("task already has an executor")
	ErrAssigneeIneligible  = errors.New("user is not an eligible executor for this direction")
)

func (s *TaskStorage) ListAssignmentRoster(ctx context.Context, taskUUID, actorID, after string, limit int) ([]string, error) {
	var users []string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		task, err := assignmentTask(tx, taskUUID, actorID, false)
		if err != nil {
			return err
		}
		users, err = NewDirectionStorage(tx).ListAccess(ctx, *task.DirectionID, models.DirectionExecutor, after, limit)
		return err
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return users, err
}

func (s *TaskStorage) Assign(ctx context.Context, taskUUID, actorID, assigneeID string, expectedVersion int64, requireActiveUser func(context.Context, string) error) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, err := assignmentTask(tx, taskUUID, actorID, true)
		if err != nil {
			return err
		}
		if current.Version != expectedVersion {
			return ErrTaskVersionConflict
		}
		if current.AssigneeUUID != nil {
			return ErrTaskAlreadyAssigned
		}
		if err := directionGrant(tx, *current.DirectionID, models.DirectionExecutor, assigneeID, true); err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrAssigneeIneligible
			}
			return err
		}
		if err := requireActiveUser(ctx, assigneeID); err != nil {
			return err
		}

		now := time.Now().UTC()
		data, err := json.Marshal(struct {
			AssigneeUUID string `json:"assignee_uuid"`
		}{AssigneeUUID: assigneeID})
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
		event := models.TaskEvent{TaskID: current.ID, Kind: "assigned", ActorID: &actorID, Data: string(data), CreatedAt: now}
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
	query := tx.Select("id", "direction_id", "assignee_uuid", "version", "queue_id", "completed_at").
		Where("uuid = ? AND direction_id IS NOT NULL", taskUUID)
	if lock {
		query = query.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	if err := query.Take(&task).Error; err != nil {
		return task, err
	}
	return task, directionGrant(tx, *task.DirectionID, models.DirectionAssigner, actorID, lock)
}

func directionGrant(tx *gorm.DB, directionID int64, role models.DirectionAccessRole, userID string, lock bool) error {
	query := tx.Where("direction_id = ? AND role = ? AND user_uuid = ?", directionID, role, userID)
	if lock {
		query = query.Clauses(clause.Locking{Strength: "SHARE"})
	}
	return query.Take(&models.DirectionAccess{}).Error
}
