package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrTaskTransferUnavailable  = errors.New("transfer requires an open task in a different queue")
	ErrTransferQueueUnavailable = errors.New("target queue must be active and configured for the service")
)

func (s *TaskStorage) Transfer(ctx context.Context, taskUUID, actorID, target, reason string, expectedVersion int64) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, err := transferableTask(tx, taskUUID, actorID, true)
		if err != nil {
			return err
		}
		if current.Version != expectedVersion {
			return ErrTaskVersionConflict
		}
		if *current.QueueID == target {
			return ErrTaskTransferUnavailable
		}
		targets, err := transferDestinations(tx, current, true)
		if err != nil {
			return err
		}
		if !slices.Contains(targets, target) {
			return ErrTransferQueueUnavailable
		}
		queues, err := lockRouteQueues(tx, []string{target}, *current.DirectionID)
		if err != nil {
			return err
		}
		if !queues[target] {
			return ErrTransferQueueUnavailable
		}
		data, err := json.Marshal(struct {
			FromQueueCode string  `json:"from_queue_code"`
			ToQueueCode   string  `json:"to_queue_code"`
			AssigneeUUID  *string `json:"previous_assignee_uuid,omitempty"`
			Reason        string  `json:"reason"`
		}{FromQueueCode: *current.QueueID, ToQueueCode: target, AssigneeUUID: current.AssigneeUUID, Reason: reason})
		if err != nil {
			return err
		}

		now := time.Now().UTC()
		current.QueueID, current.AssigneeUUID, current.StageDirectionID = &target, nil, nil
		current.Version++
		current.UpdatedAt = now
		if err := tx.Model(&current).Updates(map[string]any{
			"queue_id": target, "stage_direction_id": nil, "assignee_uuid": nil, "version": current.Version, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		event := models.TaskEvent{TaskID: current.ID, Kind: "transferred", ActorID: &actorID, Data: string(data), CreatedAt: now}
		if err := tx.Create(&event).Error; err != nil {
			return err
		}
		task = current
		return nil
	})
	return task, err
}

func (s *TaskStorage) ListTransferTargets(ctx context.Context, taskUUID, actorID, after string, limit int) ([]models.Queue, error) {
	var queues []models.Queue
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, err := transferableTask(tx, taskUUID, actorID, false)
		if err != nil {
			return err
		}
		targets, err := transferDestinations(tx, current, false)
		if err != nil || len(targets) == 0 {
			return err
		}
		active := true
		queues, err = listQueues(tx.Model(&models.Queue{}).Where("queues.code IN ? AND queues.direction_id=?", targets, *current.DirectionID), after, &active, limit)
		return err
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return queues, err
}

func transferableTask(tx *gorm.DB, taskUUID, actorID string, lock bool) (models.Task, error) {
	task, err := assignmentTask(tx, taskUUID, actorID, lock)
	if err != nil {
		return task, err
	}
	if task.Confidential || task.ServiceID == nil || task.CompletedAt != nil {
		return task, ErrTaskTransferUnavailable
	}
	var allowed bool
	if err := tx.Model(&models.Task{}).Where("id = ?", task.ID).Select(noTaskWorkflow).Scan(&allowed).Error; err != nil {
		return task, err
	}
	if !allowed {
		return task, ErrTaskTransferUnavailable
	}
	return task, nil
}

func requireTaskQueueView(tx *gorm.DB, queue, actor string, lock bool) error {
	query := tx.Where("queue_code = ? AND user_uuid = ?", queue, actor)
	if lock {
		query = query.Clauses(clause.Locking{Strength: "SHARE"})
	}
	err := query.Where("expires_at IS NULL OR expires_at > now()").Take(&models.QueueViewAccess{}).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = tx.Table("effective_queue_view_access").Where("queue_code = ? AND user_uuid = ?", queue, actor).Take(&models.QueueViewAccess{}).Error
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrQueueViewAccessDenied
	}
	return err
}

// Manual transfers can only use routes of the current service. Workflow
// actions and handoffs have their own stage transitions.
func transferDestinations(tx *gorm.DB, task models.Task, lock bool) ([]string, error) {
	var routes models.ServiceRoutes
	query := tx.Where("service_id = ?", *task.ServiceID)
	if lock {
		query = query.Clauses(clause.Locking{Strength: "SHARE"})
	}
	err := query.Take(&routes).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var codes []string
	for _, rule := range routes.Rules {
		if rule.Active && rule.QueueID != *task.QueueID {
			codes = append(codes, rule.QueueID)
		}
	}
	return codes, nil
}
