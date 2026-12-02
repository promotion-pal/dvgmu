package storage

import (
	"context"

	"gorm.io/gorm/clause"

	"dvgmu/schedula/internal/domain/models"
)

func (s *Storage) StudentFeedback(ctx context.Context, eventID, studentID string) ([]models.EventFeedback, error) {
	var rows []models.EventFeedback
	err := s.db.WithContext(ctx).Where("event_id = ? AND student_id = ?", eventID, studentID).Find(&rows).Error
	return rows, err
}

func (s *Storage) AddFeedback(ctx context.Context, row *models.EventFeedback) (bool, error) {
	result := s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(row)
	return result.RowsAffected == 1, result.Error
}

func (s *Storage) Feedback(ctx context.Context, complaint *bool, afterID int64, afterComplaint bool, limit int) ([]models.EventFeedback, error) {
	var rows []models.EventFeedback
	query := s.db.WithContext(ctx).Order("is_complaint DESC, id DESC").Limit(limit)
	if complaint != nil {
		query = query.Where("is_complaint = ?", *complaint)
	}
	if afterID > 0 {
		query = query.Where("(is_complaint, id) < (?, ?)", afterComplaint, afterID)
	}
	err := query.Find(&rows).Error
	return rows, err
}
