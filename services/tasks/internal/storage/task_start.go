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

var ErrTaskStartUnavailable = errors.New("start transition is unavailable for the current task status")

func (s *TaskStorage) Start(ctx context.Context, taskUUID, actorID string, expectedVersion int64) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Select("id", "service_id", "status_id", "version").
			Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("uuid = ? AND assignee_uuid = ?", taskUUID, actorID).
			Take(&task).Error; err != nil {
			return err
		}
		if task.Version != expectedVersion {
			return ErrTaskVersionConflict
		}
		if task.ServiceID == nil || task.StatusID == nil {
			return ErrTaskStartUnavailable
		}

		var transition models.ServiceStartTransition
		err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Take(&transition, *task.ServiceID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrTaskStartUnavailable
		}
		if err != nil {
			return err
		}
		if transition.FromStatusID != *task.StatusID {
			return ErrTaskStartUnavailable
		}
		if err := lockStartStatuses(tx, transition); err != nil {
			return err
		}

		now := time.Now().UTC()
		data, err := json.Marshal(struct {
			FromStatusID int64 `json:"from_status_id"`
			ToStatusID   int64 `json:"to_status_id"`
		}{FromStatusID: transition.FromStatusID, ToStatusID: transition.ToStatusID})
		if err != nil {
			return err
		}
		task.StatusID = &transition.ToStatusID
		task.Version++
		task.UpdatedAt = now
		if err := tx.Model(&task).Updates(map[string]any{
			"status_id": transition.ToStatusID, "version": task.Version, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		event := models.TaskEvent{TaskID: task.ID, Kind: "started", ActorID: &actorID, Data: string(data), CreatedAt: now}
		return tx.Create(&event).Error
	})
	return task, err
}
