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
	ErrTaskStartUnavailable    = errors.New("start transition is unavailable for the current task status")
	ErrTaskCompleteUnavailable = errors.New("completion transition is unavailable for the current task status")
)

func (s *TaskStorage) Start(ctx context.Context, taskUUID, actorID string, expectedVersion int64) (models.Task, error) {
	return s.transitionAssignedTask(ctx, taskUUID, actorID, expectedVersion, nil)
}

func (s *TaskStorage) Complete(ctx context.Context, taskUUID, actorID string, expectedVersion int64, result string) (models.Task, error) {
	return s.transitionAssignedTask(ctx, taskUUID, actorID, expectedVersion, &result)
}

func (s *TaskStorage) transitionAssignedTask(ctx context.Context, taskUUID, actorID string, expectedVersion int64, result *string) (models.Task, error) {
	table, eventKind, unavailable := "service_start_transitions", "started", ErrTaskStartUnavailable
	if result != nil {
		table, eventKind, unavailable = "service_complete_transitions", "completed", ErrTaskCompleteUnavailable
	}
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Select("confidential", "certificate_ready_at", "certificate_version_id", "id", "service_id", "status_id", "version", "completed_at", "author_id", "queue_id").
			Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("uuid = ? AND "+assignedExecutor, taskUUID, actorID).
			Where(noTaskWorkflow).
			Take(&task).Error; err != nil {
			return err
		}
		if task.Version != expectedVersion {
			return ErrTaskVersionConflict
		}
		if task.CertificateReadyAt != nil || (result != nil && task.CertificateVersionID != nil) || task.ServiceID == nil || task.StatusID == nil || task.CompletedAt != nil {
			return unavailable
		}

		var pending int64
		if err := tx.Model(&models.TaskClarification{}).Where("task_id = ? AND answered_at IS NULL", task.ID).Count(&pending).Error; err != nil {
			return err
		}
		var reviewPending int64
		if err := tx.Model(&models.TaskResultReview{}).Where("task_id = ?", task.ID).Count(&reviewPending).Error; err != nil {
			return err
		}
		if pending > 0 || reviewPending > 0 {
			return unavailable
		}

		var transition models.ServiceStartTransition
		err := tx.Table(table).Clauses(clause.Locking{Strength: "SHARE"}).Take(&transition, *task.ServiceID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return unavailable
		}
		if err != nil {
			return err
		}
		if transition.FromStatusID != *task.StatusID {
			return unavailable
		}
		if err := lockTransitionStatuses(tx, transition.FromStatusID, transition.ToStatusID, result != nil); err != nil {
			return err
		}

		now := time.Now().UTC()
		var review *models.TaskResultReview
		if result != nil {
			if advanced, err := advanceTaskStage(tx, &task, actorID, *result, now); err != nil || advanced {
				return err
			}
			review, err = prepareResultReview(tx, task, transition.ToStatusID, now)
			if err != nil {
				return err
			}
			if review != nil {
				transition.ToStatusID = review.WaitingStatusID
				eventKind = "result_submitted"
				task.ReviewDueAt = &review.DueAt
				if err := tx.Create(review).Error; err != nil {
					return err
				}
			}
		}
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
		changes := map[string]any{
			"status_id": transition.ToStatusID, "version": task.Version, "updated_at": now,
			"first_response_at": gorm.Expr("COALESCE(first_response_at, ?)", now),
		}
		if result != nil {
			task.Result = result
			changes["result"] = *result
			changes["result_submitted_at"] = now
			if review == nil {
				task.CompletedAt = &now
				changes["completed_at"] = now
				if err := openResultDisputeWindow(tx, &task, now, changes); err != nil {
					return err
				}
			}
		}
		if err := tx.Model(&task).Updates(changes).Error; err != nil {
			return err
		}
		if result != nil {
			if err := s.saveResultPDF(ctx, tx, task.ID); err != nil {
				return err
			}
		}
		event := models.TaskEvent{TaskID: task.ID, Kind: eventKind, ActorID: &actorID, Data: string(data), CreatedAt: now}
		return tx.Create(&event).Error
	})
	return task, err
}
