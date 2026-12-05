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

var ErrResultReviewUnavailable = errors.New("result review is unavailable for the current task state")

const noPendingResultReview = "NOT EXISTS (SELECT 1 FROM task_result_reviews WHERE task_id = tasks.id)"

func (s *TaskStorage) GetResultReview(ctx context.Context, actor, uuid string) (models.TaskResultReviewDetails, error) {
	var review models.TaskResultReviewDetails
	err := s.db.WithContext(ctx).Table("tasks").
		Select("tasks.result, tasks.version, review.due_at, review.reviewer_uuid = CAST(? AS uuid) AS can_decide", actor).
		Joins("JOIN task_result_reviews review ON review.task_id = tasks.id").
		Where("tasks.uuid = ? AND (tasks.author_id = ? OR tasks.assignee_uuid = ? OR review.reviewer_uuid = ?)", uuid, actor, actor, actor).
		Take(&review).Error
	return review, err
}

func (s *TaskStorage) DecideResult(ctx context.Context, actor, uuid string, version int64, accept bool, reason string) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("uuid = ?", uuid).Clauses(clause.Locking{Strength: "UPDATE"}).Take(&task).Error; err != nil {
			return err
		}
		var review models.TaskResultReview
		if err := tx.Where("reviewer_uuid = ?", actor).Take(&review, task.ID).Error; err != nil {
			return err
		}
		if task.Version != version {
			return ErrTaskVersionConflict
		}
		if task.CompletedAt != nil || task.StatusID == nil || *task.StatusID != review.WaitingStatusID {
			return ErrResultReviewUnavailable
		}
		now := time.Now().UTC()
		statusID, kind := review.FromStatusID, "result_returned"
		if accept {
			statusID, kind = review.FinalStatusID, "result_accepted"
			task.CompletedAt = &now
		}
		task.StatusID, task.UpdatedAt = &statusID, now
		task.Version++
		if err := tx.Model(&task).Updates(map[string]any{
			"status_id": statusID, "version": task.Version, "updated_at": now, "completed_at": task.CompletedAt,
		}).Error; err != nil {
			return err
		}
		if err := tx.Delete(&review).Error; err != nil {
			return err
		}
		data, err := json.Marshal(struct {
			FromStatusID int64  `json:"from_status_id"`
			ToStatusID   int64  `json:"to_status_id"`
			Reason       string `json:"reason,omitempty"`
		}{review.WaitingStatusID, statusID, reason})
		if err != nil {
			return err
		}
		return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: kind, ActorID: &actor, Data: string(data), CreatedAt: now}).Error
	})
	return task, err
}

func prepareResultReview(tx *gorm.DB, task models.Task, finalStatusID int64, now time.Time) (*models.TaskResultReview, error) {
	var config models.ServiceResultReviewSettings
	err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Take(&config, *task.ServiceID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if config.WaitingStatusID == *task.StatusID {
		return nil, ErrResultReviewUnavailable
	}
	if err := lockTransitionStatuses(tx, *task.StatusID, config.WaitingStatusID, false); err != nil {
		return nil, err
	}
	reviewer := task.AuthorID
	if config.ReviewerUUID != nil {
		reviewer = *config.ReviewerUUID
	}
	if reviewer == "" {
		return nil, ErrResultReviewUnavailable
	}
	return &models.TaskResultReview{
		TaskID: task.ID, FromStatusID: *task.StatusID, WaitingStatusID: config.WaitingStatusID, FinalStatusID: finalStatusID,
		ReviewerUUID: reviewer, DueAt: now.AddDate(0, 0, int(config.ReviewTimeoutMinutes/1440)).Add(time.Duration(config.ReviewTimeoutMinutes%1440) * time.Minute),
	}, nil
}

func (s *ServiceSettingsStorage) GetResultReviewSettings(ctx context.Context, id int64) (models.ServiceResultReviewSettings, error) {
	var config models.ServiceResultReviewSettings
	err := s.db.WithContext(ctx).Table("services").
		Select("services.id AS service_id, COALESCE(config.waiting_status_id, 0) AS waiting_status_id, COALESCE(config.review_timeout_minutes, 0) AS review_timeout_minutes, config.reviewer_uuid").
		Joins("LEFT JOIN service_result_review_settings config ON config.service_id = services.id").
		Where("services.id = ?", id).Take(&config).Error
	return config, err
}

func (s *ServiceSettingsStorage) UpdateResultReviewSettings(ctx context.Context, id int64, config *models.ServiceResultReviewSettings) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var svc models.Service
		if err := tx.Select("id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&svc, id).Error; err != nil {
			return err
		}
		if config == nil {
			return tx.Delete(&models.ServiceResultReviewSettings{}, id).Error
		}
		var waiting models.Status
		err := tx.Where("active AND NOT terminal").Clauses(clause.Locking{Strength: "SHARE"}).Take(&waiting, config.WaitingStatusID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrResultReviewUnavailable
		}
		if err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "service_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"waiting_status_id", "review_timeout_minutes", "reviewer_uuid"}),
		}).Create(config).Error
	})
}
