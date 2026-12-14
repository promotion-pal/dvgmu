package storage

import (
	"context"

	"gorm.io/gorm"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
)

func (s *Storage) Faculties(ctx context.Context, termID string) ([]curriculum.Faculty, error) {
	var rows []curriculum.Faculty
	err := s.db.WithContext(ctx).
		Select("faculties.*, COALESCE(c.cycle_from_course, ?) AS cycle_from_course", curriculum.DefaultCycleFromCourse).
		Joins("LEFT JOIN faculty_cycle_courses c ON c.faculty_id = faculties.id AND c.term_id = ?", termID).
		Order("faculties.name").Find(&rows).Error
	return rows, err
}

func (s *Storage) coursePlansQuery(ctx context.Context, term, faculty string, course int32) *gorm.DB {
	query := s.db.WithContext(ctx).Model(&curriculum.CoursePlan{}).Where("term_id = ?", term)
	if faculty != "" {
		query = query.Where("faculty_id = ?", faculty)
	}
	if course != 0 {
		query = query.Where("course = ?", course)
	}
	return query
}

func (s *Storage) CoursePlans(ctx context.Context, term, faculty string, course int32) ([]curriculum.CoursePlan, error) {
	query := s.coursePlansQuery(ctx, term, faculty, course)
	var rows []curriculum.CoursePlan
	err := query.Order("faculty_id, course, semester").Find(&rows).Error
	return rows, err
}

func (s *Storage) CoursePlanForDeletion(ctx context.Context, id string) (curriculum.CoursePlan, error) {
	var plan curriculum.CoursePlan
	err := s.db.WithContext(ctx).Unscoped().Take(&plan, "id = ?", id).Error
	return plan, err
}

func (s *Storage) DeleteCoursePlan(ctx context.Context, plan string) error {
	db := s.db.WithContext(ctx)
	if err := db.Where("course_plan_id = ?", plan).Delete(&models.AcademicPeriod{}).Error; err != nil {
		return err
	}
	if err := db.Where("course_plan_id = ?", plan).Delete(&models.WorkloadItem{}).Error; err != nil {
		return err
	}
	return db.Where("id = ?", plan).Delete(&curriculum.CoursePlan{}).Error
}

func (s *Storage) PlanWorkloadIDs(ctx context.Context, plan string) ([]string, error) {
	var ids []string
	err := s.db.WithContext(ctx).Model(&models.WorkloadItem{}).Where("course_plan_id = ?", plan).Pluck("id", &ids).Error
	return ids, err
}

func (s *Storage) SaveFaculty(ctx context.Context, f *curriculum.Faculty) error {
	if f.Revision == 1 {
		return s.db.WithContext(ctx).Create(f).Error
	}
	return s.db.WithContext(ctx).Save(f).Error
}

func (s *Storage) SaveFacultyCycleCourse(ctx context.Context, termID string, f curriculum.Faculty) error {
	return s.db.WithContext(ctx).Exec(`INSERT INTO faculty_cycle_courses (term_id, faculty_id, cycle_from_course)
		VALUES (?, ?, ?) ON CONFLICT (term_id, faculty_id)
		DO UPDATE SET cycle_from_course = EXCLUDED.cycle_from_course`, termID, f.ID, f.CycleFromCourse).Error
}

func (s *Storage) SaveCoursePlan(ctx context.Context, p *curriculum.CoursePlan) error {
	if p.Revision == 1 {
		return s.db.WithContext(ctx).Create(p).Error
	}
	return s.db.WithContext(ctx).Save(p).Error
}

func (s *Storage) PlanWorkloads(ctx context.Context, plan string) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	err := s.workloadBalances(ctx).Where("course_plan_id = ?", plan).Find(&rows).Error
	return rows, err
}

func (s *Storage) RemovePlanWorkload(ctx context.Context, row models.WorkloadItem) (bool, error) {
	result := s.db.WithContext(ctx).Unscoped().Where("course_plan_id = ? AND NOT EXISTS (SELECT 1 FROM workload_charges WHERE workload_id = workload_items.id)", row.CoursePlanID).Delete(&row)
	return result.RowsAffected == 1, result.Error
}

func (s *Storage) ReplacePlanPeriods(ctx context.Context, plan string, adopted []string, periods []models.AcademicPeriod) error {
	db := s.db.WithContext(ctx)
	if err := db.Where("course_plan_id = ? OR (course_plan_id IS NULL AND id IN ?)", plan, adopted).Delete(&models.AcademicPeriod{}).Error; err != nil {
		return err
	}
	if len(periods) == 0 {
		return nil
	}
	return db.CreateInBatches(&periods, 100).Error
}

func (s *Storage) PlanPlacementOutside(ctx context.Context, p curriculum.CoursePlan) (bool, error) {
	query := s.db.Where("w.course_plan_id = ?", p.ID)
	return s.placementOutside(ctx, query, p.DateFrom, p.DateTo)
}

func (s *Storage) InheritedPeriods(ctx context.Context, ids []string) ([]models.AcademicPeriod, error) {
	var rows []models.AcademicPeriod
	err := s.db.WithContext(ctx).Where("course_plan_id IS NOT NULL AND id IN ?", ids).Find(&rows).Error
	return rows, err
}
