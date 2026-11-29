package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"dvgmu/mdm/internal/domain/models"
	"dvgmu/mdm/internal/utils"
	enum "fesmu/contract/mdm/enum"
	"gorm.io/gorm"
)

type StudentRepository interface {
	FetchByUserID(context.Context, int64) ([]models.Student, error)
	FetchByRecordBook(context.Context, string) ([]models.Student, error)
	Upsert(context.Context, *models.Student) error
}

type StudentService struct{ repository StudentRepository }

func NewStudentService(repository StudentRepository) *StudentService {
	return &StudentService{repository: repository}
}

func (s *StudentService) FetchByUserID(ctx context.Context, userID int64) ([]models.Student, error) {
	if userID <= 0 {
		return nil, utils.ErrStudentNotFound
	}
	return s.repository.FetchByUserID(ctx, userID)
}

func (s *StudentService) FetchByRecordBook(ctx context.Context, recordBook string) ([]models.Student, error) {
	recordBook = strings.TrimSpace(recordBook)
	if recordBook == "" {
		return nil, utils.ErrInvalidUser
	}
	return s.repository.FetchByRecordBook(ctx, recordBook)
}

func (s *StudentService) Upsert(ctx context.Context, id, userID int64, group, recordBook string, status enum.UserStudentStatus, form enum.UserStudentEducationForm) (*models.Student, error) {
	if id < 0 {
		return nil, fmt.Errorf("%w: student id cannot be negative", utils.ErrInvalidUser)
	}
	if userID <= 0 {
		return nil, fmt.Errorf("%w: user_id is required", utils.ErrInvalidUser)
	}
	student := &models.Student{ID: id, UserID: userID, Group: strings.TrimSpace(group), RecordBook: strings.TrimSpace(recordBook), Status: status, EducationForm: form, UpdatedAt: time.Now().UTC()}
	if _, _, err := student.ParseRecordBookCode(); err != nil {
		return nil, err
	}
	if student.Group == "" {
		return nil, fmt.Errorf("%w: group is required", utils.ErrInvalidUser)
	}
	if status == enum.UserStudentStatus_USER_STUDENT_STATUS_UNSPECIFIED {
		return nil, fmt.Errorf("%w: student status is required", utils.ErrInvalidUser)
	}
	if form == enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_UNSPECIFIED {
		return nil, fmt.Errorf("%w: education form is required", utils.ErrInvalidUser)
	}
	if id == 0 {
		student.CreatedAt = student.UpdatedAt
	}
	if err := s.repository.Upsert(ctx, student); errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrStudentNotFound
	} else if err != nil {
		return nil, err
	}
	return student, nil
}
