package storage

import (
	"context"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

func (s *Storage) Faculties(ctx context.Context) ([]curriculum.Faculty, error) {
	var rows []curriculum.Faculty
	err := s.db.WithContext(ctx).Order("name").Find(&rows).Error
	return rows, err
}

func (s *Storage) CoursePlans(ctx context.Context, term string) ([]curriculum.CoursePlan, error) {
	var rows []curriculum.CoursePlan
	err := s.db.WithContext(ctx).Where("term_id = ?", term).Order("faculty_id, course").Find(&rows).Error
	return rows, err
}

func (s *Storage) SaveFaculty(ctx context.Context, f *curriculum.Faculty) error {
	if f.Revision == 1 {
		return s.db.WithContext(ctx).Create(f).Error
	}
	return s.db.WithContext(ctx).Save(f).Error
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
	result := s.db.WithContext(ctx).Where("course_plan_id = ? AND NOT EXISTS (SELECT 1 FROM workload_charges WHERE workload_id = workload_items.id)", row.CoursePlanID).Delete(&row)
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
	var exists bool
	err := s.db.WithContext(ctx).Raw(`SELECT EXISTS (SELECT 1 FROM workload_items w JOIN workload_charges ch ON ch.workload_id=w.id
		JOIN events e ON e.id=ch.event_id WHERE w.course_plan_id=? AND e.deleted_at IS NULL AND e.status IN ? AND (e.date < ? OR e.date > ?))`, p.ID, []scheduleenum.EventStatus{scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED}, p.DateFrom, p.DateTo).Scan(&exists).Error
	return exists, err
}

func (s *Storage) InheritedPeriods(ctx context.Context, ids []string) ([]models.AcademicPeriod, error) {
	var rows []models.AcademicPeriod
	err := s.db.WithContext(ctx).Where("course_plan_id IS NOT NULL AND id IN ?", ids).Find(&rows).Error
	return rows, err
}
