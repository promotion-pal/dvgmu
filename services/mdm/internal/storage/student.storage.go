package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"dvgmu/mdm/internal/domain/models"
	enum "fesmu/contract/mdm/enum"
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

func (s *StudentStorage) SearchDirectory(ctx context.Context, query string, facultyCode int32, studentGroup string, limit int) ([]models.Student, error) {
	query = strings.TrimSpace(query)
	studentGroup = strings.TrimSpace(studentGroup)
	if limit < 1 || limit > 100 {
		limit = 50
	}
	db := s.db.WithContext(ctx).Preload("User.Roles").Preload("User.Permissions").Joins("JOIN users ON users.id = students.user_id")
	if facultyCode > 0 {
		db = db.Where(`CASE WHEN btrim(students.record_book) ~ '^[0-9]{7}$' THEN substring(btrim(students.record_book), 1, 2)::int ELSE 0 END = ?`, facultyCode)
	}
	if studentGroup != "" {
		db = db.Where(`lower(btrim(students."group")) = lower(?)`, studentGroup)
	}
	for _, token := range strings.Fields(query) {
		pattern := "%" + token + "%"
		db = db.Where(`(users.last_name ILIKE ? OR users.first_name ILIKE ? OR users.patronymic ILIKE ? OR users.email ILIKE ? OR students."group" ILIKE ? OR students.record_book ILIKE ?)`, pattern, pattern, pattern, pattern, pattern, pattern)
	}
	var students []models.Student
	if err := db.Order("students.group, users.last_name, users.first_name, users.id").Limit(limit).Find(&students).Error; err != nil {
		return nil, fmt.Errorf("search student directory: %w", err)
	}
	return students, nil
}

func (s *StudentStorage) ListDirectoryGroups(ctx context.Context) ([]string, error) {
	var groups []string
	if err := s.db.WithContext(ctx).Model(&models.Student{}).Distinct(`btrim("group")`).Where(`btrim("group") <> ''`).Order(`btrim("group")`).Pluck(`btrim("group")`, &groups).Error; err != nil {
		return nil, fmt.Errorf("list student directory groups: %w", err)
	}
	return groups, nil
}

func (s *StudentStorage) ListGroupsByFacultyCourse(ctx context.Context, facultyCode, course int32) ([]string, error) {
	var students []models.Student
	if err := s.db.WithContext(ctx).
		Select(`"group", record_book, course_override`).
		Where(`status = ? AND btrim("group") <> '' AND btrim(record_book) ~ '^[0-9]{7}$' AND substring(btrim(record_book), 1, 2)::int = ?`, enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, facultyCode).
		Find(&students).Error; err != nil {
		return nil, fmt.Errorf("list active student groups by faculty: %w", err)
	}
	seen := make(map[string]struct{})
	groups := make([]string, 0)
	for i := range students {
		currentCourse, err := students[i].ParseCourse()
		if err != nil || int32(currentCourse) != course {
			continue
		}
		group := strings.TrimSpace(students[i].Group)
		key := strings.ToLower(group)
		if group == "" {
			continue
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		groups = append(groups, group)
	}
	sort.Strings(groups)
	return groups, nil
}

func (s *StudentStorage) ListGroupMembers(ctx context.Context, facultyCode, course int32, groupCodes []string) ([]models.Student, error) {
	db := s.db.WithContext(ctx).
		Preload("User").
		Joins("JOIN users ON users.id = students.user_id").
		Where("students.status = ? AND users.status = ?", enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, enum.UserStatus_USER_STATUS_ACTIVE).
		Where(`btrim(students.record_book) ~ '^[0-9]{7}$' AND substring(btrim(students.record_book), 1, 2)::int = ?`, facultyCode)
	if len(groupCodes) > 0 {
		normalized := make([]string, 0, len(groupCodes))
		for _, group := range groupCodes {
			normalized = append(normalized, strings.ToLower(strings.TrimSpace(group)))
		}
		db = db.Where(`lower(btrim(students."group")) IN ?`, normalized)
	}
	var candidates []models.Student
	if err := db.Order(`students."group", users.last_name, users.first_name, students.id`).Find(&candidates).Error; err != nil {
		return nil, fmt.Errorf("list students in test audience: %w", err)
	}
	result := make([]models.Student, 0, len(candidates))
	seenUsers := make(map[int64]struct{}, len(candidates))
	for i := range candidates {
		currentCourse, err := candidates[i].ParseCourse()
		if err != nil || int32(currentCourse) != course {
			continue
		}
		if _, exists := seenUsers[candidates[i].UserID]; exists {
			continue
		}
		seenUsers[candidates[i].UserID] = struct{}{}
		result = append(result, candidates[i])
	}
	return result, nil
}

func (s *StudentStorage) Upsert(ctx context.Context, student *models.Student) error {
	db := s.db.WithContext(ctx)
	if student.Education == nil {
		student.Education = []models.StudentEducationRecord{}
	}
	if student.ID == 0 {
		return db.Create(student).Error
	}
	educationJSON, err := json.Marshal(student.Education)
	if err != nil {
		return fmt.Errorf("encode student education: %w", err)
	}
	result := db.Model(&models.Student{}).Where("id = ?", student.ID).Updates(map[string]any{
		"user_id": student.UserID, "group": student.Group, "record_book": student.RecordBook,
		"status": student.Status, "education_form": student.EducationForm,
		"education": string(educationJSON), "updated_at": student.UpdatedAt,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
