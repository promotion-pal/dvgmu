package storage

import (
	"context"

	"gorm.io/gorm"

	"dvgmu/schedula/internal/curriculum"
)

type CoursePlanOption struct {
	TermID      string
	TermName    string
	FacultyID   string
	FacultyName string
	Course      int32
	Semester    int32
}

func (s *Storage) availablePlans(ctx context.Context) *gorm.DB {
	return s.db.WithContext(ctx).Table("course_plans AS p").
		Joins("JOIN terms t ON t.id = p.term_id AND NOT t.separate_archive").
		Joins("JOIN faculties f ON f.id = p.faculty_id").
		Where("p.deleted_at IS NULL")
}

func (s *Storage) CoursePlanOptions(ctx context.Context, term string) ([]CoursePlanOption, error) {
	query := s.availablePlans(ctx)
	if term != "" {
		query = query.Where("p.term_id = ?", term)
	}
	var rows []CoursePlanOption
	err := query.Select("p.term_id, t.name AS term_name, p.faculty_id, f.name AS faculty_name, p.course, p.semester").
		Order("t.date_from DESC, f.name, p.course, p.semester").Find(&rows).Error
	return rows, err
}

type PlanDiscipline struct {
	curriculum.Discipline
	SubjectName string
}

type PlanDetails struct {
	ID          string
	FacultyName string
	Semester    int32
	Groups      []string         `gorm:"serializer:json"`
	Disciplines []PlanDiscipline `gorm:"serializer:json"`
}

func (s *Storage) CoursePlanDisciplines(ctx context.Context, term, faculty string, course, semester, department int32) ([]PlanDetails, error) {
	query := s.availablePlans(ctx).Where("p.term_id = ? AND p.faculty_id = ? AND p.course = ?", term, faculty, course)
	if semester != 0 {
		query = query.Where("p.semester = ?", semester)
	}
	var rows []PlanDetails
	err := query.Select(`p.id, p.semester, p.groups, f.name AS faculty_name,
		(SELECT jsonb_agg(line || jsonb_build_object('SubjectName', s.name, 'DepartmentID', s.department_id) ORDER BY pos)
		 FROM jsonb_array_elements(p.disciplines) WITH ORDINALITY AS d(line, pos)
		 JOIN subjects s ON s.id = line->>'SubjectID'
		 WHERE ? = 0 OR s.department_id = ?) AS disciplines`, department, department).Find(&rows).Error
	return rows, err
}
