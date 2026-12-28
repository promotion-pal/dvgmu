package storage

import (
	"context"
	"errors"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrClarificationUnavailable = errors.New("clarification is unavailable for the current task state")

const noPendingClarification = `NOT EXISTS (
	SELECT 1 FROM task_clarifications pending WHERE pending.task_id = tasks.id AND pending.answered_at IS NULL
)`

func (s *TaskStorage) ListClarifications(ctx context.Context, actor, uuid string, after int64, limit int) ([]models.TaskClarification, error) {
	var rows []models.TaskClarification
	err := s.db.WithContext(ctx).Table("tasks").
		Select("clarifications.*").
		Joins("LEFT JOIN task_clarifications clarifications ON clarifications.task_id = tasks.id AND (CAST(? AS bigint) = 0 OR clarifications.id < ?)", after, after).
		Where("tasks.uuid = ? AND (tasks.author_id = ? OR "+assignedExecutor+")", uuid, actor, actor).
		Order("clarifications.id DESC").Limit(limit).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	if rows[0].ID == 0 {
		return nil, nil
	}
	return rows, nil
}

func (s *TaskStorage) ChangeClarification(ctx context.Context, actor, uuid string, version, clarificationID int64, text string) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		query := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("uuid = ?", uuid)
		if clarificationID == 0 {
			query = query.Where(assignedExecutor, actor).Where(noTaskWorkflow)
		} else {
			query = query.Where("author_id = ?", actor)
		}
		if err := query.Take(&task).Error; err != nil {
			return err
		}
		if task.Version != version {
			return ErrTaskVersionConflict
		}
		if task.StatusID == nil || task.CompletedAt != nil || task.CertificateVersionID != nil {
			return ErrClarificationUnavailable
		}

		now := time.Now().UTC()
		eventKind := "clarification_requested"
		var nextStatus int64
		if clarificationID == 0 {
			var reviewing int64
			if err := tx.Model(&models.TaskResultReview{}).Where("task_id = ?", task.ID).Count(&reviewing).Error; err != nil {
				return err
			}
			if task.ServiceID == nil || reviewing > 0 {
				return ErrClarificationUnavailable
			}
			var rule models.ServiceClarificationTransition
			err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Take(&rule, *task.ServiceID).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrClarificationUnavailable
			}
			if err != nil {
				return err
			}
			if rule.FromStatusID != *task.StatusID {
				return ErrClarificationUnavailable
			}
			if err := lockTransitionStatuses(tx, rule.FromStatusID, rule.WaitingStatusID, false); err != nil {
				return err
			}
			question := models.TaskClarification{
				TaskID: task.ID, FromStatusID: rule.FromStatusID, WaitingStatusID: rule.WaitingStatusID,
				Question: text, RequestedBy: actor, RequestedAt: now,
			}
			if err := tx.Create(&question).Error; err != nil {
				if errors.Is(err, gorm.ErrDuplicatedKey) {
					return ErrClarificationUnavailable
				}
				return err
			}
			nextStatus = rule.WaitingStatusID
		} else {
			var question models.TaskClarification
			err := tx.Where("task_id = ? AND answered_at IS NULL", task.ID).Take(&question, clarificationID).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrClarificationUnavailable
			}
			if err != nil {
				return err
			}
			if question.WaitingStatusID != *task.StatusID {
				return ErrClarificationUnavailable
			}
			if err := tx.Model(&question).Updates(map[string]any{
				"answer": text, "answered_by": actor, "answered_at": now,
			}).Error; err != nil {
				return err
			}
			nextStatus, eventKind = question.FromStatusID, "clarification_answered"
		}

		task.StatusID, task.UpdatedAt = &nextStatus, now
		task.Version++
		changes := map[string]any{
			"status_id": nextStatus, "version": task.Version, "updated_at": now,
		}
		if clarificationID == 0 {
			changes["first_response_at"] = gorm.Expr("COALESCE(first_response_at, ?)", now)
		}
		if err := tx.Model(&task).Updates(changes).Error; err != nil {
			return err
		}
		return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: eventKind, ActorID: &actor, CreatedAt: now}).Error
	})
	return task, err
}

func (s *ServiceSettingsStorage) GetClarificationTransition(ctx context.Context, id int64) (models.ServiceClarificationTransition, error) {
	var rule models.ServiceClarificationTransition
	err := s.db.WithContext(ctx).Table("services").
		Select("services.id AS service_id, COALESCE(rule.from_status_id, 0) AS from_status_id, COALESCE(rule.waiting_status_id, 0) AS waiting_status_id").
		Joins("LEFT JOIN service_clarification_transitions rule ON rule.service_id = services.id").
		Where("services.id = ?", id).Take(&rule).Error
	return rule, err
}

func (s *ServiceSettingsStorage) UpdateClarificationTransition(ctx context.Context, id int64, rule *models.ServiceClarificationTransition) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&service, id).Error; err != nil {
			return err
		}
		if rule == nil {
			return tx.Delete(&models.ServiceClarificationTransition{}, id).Error
		}
		if err := lockTransitionStatuses(tx, rule.FromStatusID, rule.WaitingStatusID, false); err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "service_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"from_status_id", "waiting_status_id"}),
		}).Create(rule).Error
	})
}
