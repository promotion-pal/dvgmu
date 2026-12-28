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
		Select("tasks.result, tasks.version, review.due_at, (review.reviewer_uuid = CAST(? AS uuid) AND review.due_at > clock_timestamp()) AS can_decide", actor).
		Joins("JOIN task_result_reviews review ON review.task_id = tasks.id").
		Where("tasks.uuid = ? AND (tasks.author_id = ? OR "+assignedExecutor+" OR (NOT tasks.confidential AND review.reviewer_uuid = ?))", uuid, actor, actor, actor).
		Take(&review).Error
	return review, err
}

func (s *TaskStorage) DecideResult(ctx context.Context, actor, uuid string, version int64, accept bool, reason string) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("uuid = ?", uuid).Clauses(clause.Locking{Strength: "UPDATE"}).Take(&task).Error; err != nil {
			return err
		}
		if task.Confidential && actor != task.AuthorID {
			return gorm.ErrRecordNotFound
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
		if !now.Before(review.DueAt) {
			return ErrResultReviewUnavailable
		}
		statusID, kind := review.FromStatusID, "result_returned"
		if accept {
			statusID, kind = review.FinalStatusID, "result_accepted"
			task.CompletedAt = &now
		}
		return finishResultReview(tx, &task, &review, statusID, now, kind, &actor, reason)
	})
	return task, err
}

// CloseExpiredResultReviews skips tasks already locked by another instance or a manual decision.
func (s *TaskStorage) CloseExpiredResultReviews(ctx context.Context, limit int) (int, error) {
	var closed int
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now().UTC()
		var tasks []models.Task
		if err := tx.Model(&models.Task{}).Select("tasks.id", "tasks.version").
			Joins("JOIN task_result_reviews review ON review.task_id = tasks.id").
			Where("review.due_at <= ? AND tasks.completed_at IS NULL AND tasks.status_id = review.waiting_status_id", now).
			Order("review.due_at, review.task_id").
			Limit(limit).
			Clauses(clause.Locking{Strength: "UPDATE", Table: clause.Table{Name: "tasks"}, Options: "SKIP LOCKED"}).
			Find(&tasks).Error; err != nil {
			return err
		}
		for i := range tasks {
			task := &tasks[i]
			// Read the current review after locking the task, in case it was returned and resubmitted.
			var review models.TaskResultReview
			err := tx.Table("task_result_reviews review").Select("review.*").
				Joins("JOIN tasks ON tasks.id = review.task_id AND tasks.status_id = review.waiting_status_id").
				Where("review.task_id = ? AND review.due_at <= ? AND tasks.completed_at IS NULL", task.ID, now).
				Take(&review).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				continue
			}
			if err != nil {
				return err
			}
			task.CompletedAt = &now
			if err := finishResultReview(tx, task, &review, review.FinalStatusID, now, "result_auto_closed", nil, ""); err != nil {
				return err
			}
			closed++
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return closed, nil
}

func finishResultReview(tx *gorm.DB, task *models.Task, review *models.TaskResultReview, statusID int64, now time.Time, kind string, actor *string, reason string) error {
	task.StatusID, task.UpdatedAt = &statusID, now
	task.Version++
	changes := map[string]any{
		"status_id": statusID, "version": task.Version, "updated_at": now, "completed_at": task.CompletedAt,
	}
	if task.CompletedAt == nil {
		changes["result_submitted_at"] = nil
		if err := tx.Exec(`UPDATE task_reports r SET accepted_at = NULL
			FROM task_workflows w WHERE w.task_id = ? AND r.task_id = w.task_id
			AND r.stage_code = w.stage_code AND r.accepted_at IS NOT NULL`, task.ID).Error; err != nil {
			return err
		}
	}
	if err := tx.Model(task).Updates(changes).Error; err != nil {
		return err
	}
	if err := tx.Delete(review).Error; err != nil {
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
	return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: kind, ActorID: actor, Data: string(data), CreatedAt: now}).Error
}

func prepareResultReview(tx *gorm.DB, task models.Task, finalStatusID int64, now time.Time, workflow bool) (*models.TaskResultReview, error) {
	if task.ServiceID == nil {
		return nil, nil
	}
	var config models.ServiceResultReviewSettings
	err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Take(&config, *task.ServiceID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if config.WaitingStatusID == *task.StatusID {
		if !workflow {
			return nil, ErrResultReviewUnavailable
		}
		if err := lockWorkflowStatus(tx, config.WaitingStatusID, false); err != nil {
			return nil, err
		}
	} else if err := lockTransitionStatuses(tx, *task.StatusID, config.WaitingStatusID, false); err != nil {
		return nil, err
	}
	reviewer := task.AuthorID
	if config.ReviewerUUID != nil && !task.Confidential {
		reviewer = *config.ReviewerUUID
	}
	if reviewer == "" {
		return nil, ErrResultReviewUnavailable
	}
	review := &models.TaskResultReview{
		TaskID: task.ID, FromStatusID: *task.StatusID, WaitingStatusID: config.WaitingStatusID, FinalStatusID: finalStatusID,
		ReviewerUUID: reviewer, DueAt: now.AddDate(0, 0, int(config.ReviewTimeoutMinutes/1440)).Add(time.Duration(config.ReviewTimeoutMinutes%1440) * time.Minute),
	}
	return review, tx.Create(review).Error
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

func (s *TaskStorage) ListResultReviews(ctx context.Context, reviewer string, after *models.TaskResultReviewCursor, limit int) ([]models.TaskResultReviewListItem, error) {
	var reviews []models.TaskResultReviewListItem
	query := s.pendingReviews(ctx, reviewer).Select("review.task_id, review.due_at, tasks.uuid, tasks.number, tasks.title")
	if after != nil {
		query = query.Where("(review.due_at, review.task_id) > (?, ?)", after.DueAt, after.TaskID)
	}
	err := query.Order("review.due_at ASC, review.task_id ASC").Limit(limit).Find(&reviews).Error
	return reviews, err
}

func (s *TaskStorage) pendingReviews(ctx context.Context, reviewer string) *gorm.DB {
	return s.db.WithContext(ctx).Table("task_result_reviews review").
		Joins("JOIN tasks ON tasks.id = review.task_id AND tasks.status_id = review.waiting_status_id").
		Where("(NOT tasks.confidential OR tasks.author_id = review.reviewer_uuid::text) AND review.reviewer_uuid = ? AND review.due_at > statement_timestamp() AND tasks.completed_at IS NULL", reviewer)
}
