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
	SearchDirectory(context.Context, string, int32, string, int) ([]models.Student, error)
	ListDirectoryGroups(context.Context) ([]string, error)
	ListGroupsByFacultyCourse(context.Context, int32, int32) ([]string, error)
	ListGroupMembers(context.Context, int32, int32, []string) ([]models.Student, error)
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

func (s *StudentService) SearchDirectory(ctx context.Context, query string, facultyCode int32, group string, limit int) ([]models.Student, error) {
	return s.repository.SearchDirectory(ctx, query, facultyCode, group, limit)
}

func (s *StudentService) ListDirectoryGroups(ctx context.Context) ([]string, error) {
	return s.repository.ListDirectoryGroups(ctx)
}

func (s *StudentService) ListGroupsByFacultyCourse(ctx context.Context, facultyCode, course int32) ([]string, error) {
	if facultyCode <= 0 || course <= 0 {
		return nil, utils.ErrInvalidUser
	}
	return s.repository.ListGroupsByFacultyCourse(ctx, facultyCode, course)
}

func (s *StudentService) ListGroupMembers(ctx context.Context, facultyCode, course int32, groupCodes []string) ([]models.Student, error) {
	if facultyCode <= 0 || course <= 0 || len(groupCodes) > 300 {
		return nil, utils.ErrInvalidUser
	}
	normalized := make([]string, 0, len(groupCodes))
	seen := make(map[string]struct{}, len(groupCodes))
	for _, group := range groupCodes {
		group = strings.TrimSpace(group)
		key := strings.ToLower(group)
		if group == "" {
			return nil, utils.ErrInvalidUser
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		normalized = append(normalized, group)
	}
	return s.repository.ListGroupMembers(ctx, facultyCode, course, normalized)
}

func (s *StudentService) Upsert(ctx context.Context, id, userID int64, group, recordBook string, status enum.UserStudentStatus, form enum.UserStudentEducationForm, education []models.StudentEducationRecord) (*models.Student, error) {
	if id < 0 {
		return nil, fmt.Errorf("%w: student id cannot be negative", utils.ErrInvalidUser)
	}
	if userID <= 0 {
		return nil, fmt.Errorf("%w: user_id is required", utils.ErrInvalidUser)
	}
	if education == nil {
		education = []models.StudentEducationRecord{}
	}
	for index := range education {
		record := &education[index]
		record.Subject = strings.TrimSpace(record.Subject)
		record.Teacher = strings.TrimSpace(record.Teacher)
		record.Semester = strings.TrimSpace(record.Semester)
		record.Note = strings.TrimSpace(record.Note)
		if record.Subject == "" {
			return nil, fmt.Errorf("%w: education record %d has no subject", utils.ErrInvalidUser, index+1)
		}
		if record.LessonDate.IsZero() {
			return nil, fmt.Errorf("%w: education record %d has no lesson date", utils.ErrInvalidUser, index+1)
		}
		if record.Grade < 0 || record.Grade > 5 {
			return nil, fmt.Errorf("%w: education record %d grade must be from 0 to 5", utils.ErrInvalidUser, index+1)
		}
		if record.Attendance < enum.UserStudentAttendanceStatus_USER_STUDENT_ATTENDANCE_STATUS_PRESENT || record.Attendance > enum.UserStudentAttendanceStatus_USER_STUDENT_ATTENDANCE_STATUS_LATE {
			return nil, fmt.Errorf("%w: education record %d has invalid attendance status", utils.ErrInvalidUser, index+1)
		}
	}
	student := &models.Student{ID: id, UserID: userID, Group: strings.TrimSpace(group), RecordBook: strings.TrimSpace(recordBook), Status: status, EducationForm: form, Education: education, UpdatedAt: time.Now().UTC()}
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
