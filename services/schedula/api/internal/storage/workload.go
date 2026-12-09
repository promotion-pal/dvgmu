package storage

import (
	"context"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

func (s *Storage) workloadBalances(ctx context.Context) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.WorkloadItem{}).
		Select("workload_items.*, faculty_name, COALESCE(balance.draft_hours, 0) AS draft_hours, COALESCE(balance.published_hours, 0) AS published_hours").
		Joins(`LEFT JOIN (SELECT cp.id AS plan_id, f.name AS faculty_name FROM course_plans cp JOIN faculties f ON cp.faculty_id = f.id) faculty ON faculty.plan_id = workload_items.course_plan_id`).
		Joins(`LEFT JOIN LATERAL (
			SELECT SUM(p.hours) FILTER (WHERE e.status = ?) AS draft_hours,
			       SUM(p.hours) FILTER (WHERE e.status = ?) AS published_hours
			FROM workload_charges ch JOIN workload_placements p ON p.event_id = ch.event_id JOIN events e ON e.id = p.event_id
			WHERE ch.workload_id = workload_items.id AND e.deleted_at IS NULL
		) balance ON true`, scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED)
}

func (s *Storage) WorkloadsForEvent(ctx context.Context, eventID string) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	err := s.workloadBalances(ctx).Joins("JOIN workload_charges ch ON ch.workload_id = workload_items.id").
		Where("ch.event_id = ?", eventID).Order("workload_items.id").Find(&rows).Error
	return rows, err
}

func (s *Storage) WorkloadPlacements(ctx context.Context, ids []string) ([]models.WorkloadPlacement, error) {
	var linked []models.WorkloadPlacement
	err := s.db.WithContext(ctx).Model(&models.WorkloadPlacement{}).
		Where("event_id IN ?", ids).Select("event_id, hours").Order("event_id").Find(&linked).Error
	return linked, err
}

func (s *Storage) PlacedDrafts(ctx context.Context, workloadIDs []string, dates []time.Time) ([]models.Event, error) {
	var drafts []models.Event
	err := s.events(ctx).Where("EXISTS (SELECT 1 FROM workload_charges ch WHERE ch.event_id = events.id AND ch.workload_id IN ?)", workloadIDs).
		Where("events.date IN ? AND events.status = ?", dates, scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
		Find(&drafts).Error
	return drafts, err
}

// Include removed events so retrying the same revision can return its original result.
func (s *Storage) DraftRemovalEvent(ctx context.Context, id string, allowUnlinked bool) (models.Event, error) {
	var event models.Event
	query := s.db.WithContext(ctx).Unscoped().Select("events.id, events.type, events.revision, events.status, events.deleted_at, events.series_id, events.department_id, events.cycle_id")
	if allowUnlinked {
		query = query.Where("events.date IS NOT NULL AND events.start_minute IS NOT NULL")
	} else {
		query = query.Joins("JOIN workload_placements p ON p.event_id = events.id")
	}
	err := query.Take(&event, "events.id = ?", id).Error
	return event, err
}

func (s *Storage) RemoveDraft(ctx context.Context, event models.Event, series bool) error {
	query := s.db.WithContext(ctx).Where("status = ?", scheduleenum.EventStatus_EVENT_STATUS_DRAFT)
	if series && event.SeriesID != nil && (event.DepartmentID != 0 || event.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE) {
		query = query.Where("series_id = ? AND cycle_id IS NULL", *event.SeriesID)
	} else {
		query = query.Where("id = ? AND revision = ?", event.ID, event.Revision)
	}
	result := query.Delete(&models.Event{})
	if result.Error == nil && result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return result.Error
}

func (s *Storage) PlacementByEvent(ctx context.Context, id string) (models.WorkloadPlacement, error) {
	var placement models.WorkloadPlacement
	err := s.db.WithContext(ctx).Take(&placement, "event_id = ?", id).Error
	return placement, err
}

func (s *Storage) PlacementsByRequest(ctx context.Context, key string) ([]models.WorkloadPlacement, error) {
	var rows []models.WorkloadPlacement
	err := s.db.WithContext(ctx).Where("request_id = ?", key).Order("ordinal").Find(&rows).Error
	return rows, err
}

func (s *Storage) InsertPlacements(ctx context.Context, rows []models.WorkloadPlacement, items []models.WorkloadItem) error {
	db := s.db.WithContext(ctx)
	if err := db.CreateInBatches(&rows, 100).Error; err != nil {
		return err
	}
	charges := make([]models.WorkloadCharge, 0, len(rows)*len(items))
	for _, row := range rows {
		for _, item := range items {
			charges = append(charges, models.WorkloadCharge{EventID: row.EventID, WorkloadID: item.ID})
		}
	}
	return db.CreateInBatches(&charges, 100).Error
}

func (s *Storage) Workload(ctx context.Context, termID string) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	err := s.workloadBalances(ctx).Where("term_id = ?", termID).Order("date_from, subject_id, id").Find(&rows).Error
	return rows, err
}

func (s *Storage) LectureWorkload(ctx context.Context, termID, subjectID, instructorID string, date *time.Time) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	query := s.workloadBalances(ctx).Where("term_id = ? AND type = ? AND subject_id = ?",
		termID, scheduleenum.EventType_EVENT_TYPE_LECTURE, subjectID)
	if instructorID != "" {
		query = query.Where("instructor_id = ?", instructorID)
	}
	if date != nil {
		query = query.Where("date_from <= ? AND date_to >= ?", *date, *date)
	}
	err := query.Order("id").Find(&rows).Error
	return rows, err
}

func (s *Storage) WorkloadByID(ctx context.Context, id string) (models.WorkloadItem, error) {
	var row models.WorkloadItem
	err := s.workloadBalances(ctx).Take(&row, "workload_items.id = ?", id).Error
	return row, err
}

func (s *Storage) WorkloadByIDs(ctx context.Context, ids []string) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	err := s.workloadBalances(ctx).Where("workload_items.id IN ?", ids).Find(&rows).Error
	return rows, err
}

func (s *Storage) SaveWorkload(ctx context.Context, row *models.WorkloadItem) (bool, error) {
	db := s.db.WithContext(ctx)
	if row.Revision == 1 {
		result := db.Clauses(clause.OnConflict{DoNothing: true}).Create(row)
		return result.RowsAffected == 1, result.Error
	}
	result := db.Model(row).Where("revision = ? AND term_id = ?", row.Revision-1, row.TermID).
		Select("Revision", "DepartmentID", "InstructorID", "SubjectID", "Type", "Audiences", "DateFrom", "DateTo",
			"PlannedHours", "HoursPerClass", "DurationMinutes", "Equipment").Updates(row)
	return result.RowsAffected == 1, result.Error
}
