package storage

import (
	"context"
	"fmt"
	"strings"

	"dvgmu/mdm/internal/domain/models"
	"gorm.io/gorm"
)

type StudentStorage struct{ db *gorm.DB }

func NewStudentStorage(db *gorm.DB) *StudentStorage { return &StudentStorage{db: db} }

func (s *StudentStorage) FetchByUserID(ctx context.Context, userID int64) ([]models.Student, error) {
	var students []models.Student
	if err := s.db.WithContext(ctx).Where("user_id = ?", userID).Order("id").Find(&students).Error; err != nil {
		return nil, fmt.Errorf("fetch students for user %d: %w", userID, err)
	}
	return students, nil
}

func (s *StudentStorage) FetchByRecordBook(ctx context.Context, recordBook string) ([]models.Student, error) {
	var students []models.Student
	if err := s.db.WithContext(ctx).Where("record_book ILIKE ?", "%"+strings.TrimSpace(recordBook)+"%").Order("user_id, id").Find(&students).Error; err != nil {
		return nil, fmt.Errorf("fetch students by record book: %w", err)
	}
	return students, nil
}

func (s *StudentStorage) Upsert(ctx context.Context, student *models.Student) error {
	db := s.db.WithContext(ctx)
	if student.ID == 0 {
		return db.Create(student).Error
	}
	result := db.Model(&models.Student{}).Where("id = ?", student.ID).Updates(map[string]any{
		"user_id": student.UserID, "group": student.Group, "record_book": student.RecordBook,
		"status": student.Status, "education_form": student.EducationForm,
		"updated_at": student.UpdatedAt,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
