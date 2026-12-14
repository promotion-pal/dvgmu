package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const reviewQueueSettingID = 1

var ErrReviewQueueInactive = errors.New("review queue must be active")

func (s *QueueStorage) GetReviewQueue(ctx context.Context) (*string, error) {
	var setting models.ReviewQueueSetting
	err := s.db.WithContext(ctx).Take(&setting, reviewQueueSettingID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &setting.QueueCode, nil
}

func (s *QueueStorage) UpdateReviewQueue(ctx context.Context, queueCode *string) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if queueCode == nil {
			return tx.Delete(&models.ReviewQueueSetting{}, reviewQueueSettingID).Error
		}
		var queue models.Queue
		if err := tx.Select("code", "active").Clauses(clause.Locking{Strength: "SHARE"}).
			Take(&queue, "code = ?", *queueCode).Error; err != nil {
			return err
		}
		if !queue.Active {
			return ErrReviewQueueInactive
		}
		setting := models.ReviewQueueSetting{ID: reviewQueueSettingID, QueueCode: queue.Code}
		return tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "id"}}, DoUpdates: clause.AssignmentColumns([]string{"queue_code"}),
		}).Create(&setting).Error
	})
}

// An unavailable review queue must not block submission.
func activeReviewQueue(tx *gorm.DB) (*string, error) {
	var queue models.Queue
	err := tx.Table("queues AS q").Select("q.code").
		Joins("JOIN review_queue_settings AS r ON r.queue_code = q.code").
		Where("r.id = ? AND q.active", reviewQueueSettingID).
		Clauses(clause.Locking{Strength: "SHARE", Table: clause.Table{Name: "q"}}).
		Take(&queue).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &queue.Code, nil
}
