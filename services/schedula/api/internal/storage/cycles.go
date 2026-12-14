package storage

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
	enums "fesmu/contract/schedula/enum"
)

func (s *Storage) Cycles(ctx context.Context, term string, department int32) ([]models.Cycle, error) {
	var cycles []models.Cycle
	query := s.db.WithContext(ctx).Model(&models.Cycle{}).
		Joins("JOIN workload_items w ON w.id = cycles.workload_id JOIN subjects sub ON sub.id = w.subject_id").
		Where("w.term_id = ?", term)
	if department != 0 {
		query = query.Where("sub.department_id = ? AND w.department_id = ?", department, department)
	}
	err := query.Order("cycles.id").Find(&cycles).Error
	return cycles, err
}

func (s *Storage) Cycle(ctx context.Context, id string) (models.Cycle, error) {
	var cycle models.Cycle
	err := s.db.WithContext(ctx).Take(&cycle, "id = ?", id).Error
	return cycle, err
}

func (s *Storage) CyclesByIDs(ctx context.Context, ids []string) ([]models.Cycle, error) {
	var cycles []models.Cycle
	err := s.db.WithContext(ctx).Where("id IN ?", ids).Find(&cycles).Error
	return cycles, err
}

func (s *Storage) CycleForWorkload(ctx context.Context, id string) (bool, error) {
	var count int64
	err := s.db.WithContext(ctx).Model(&models.CycleWorkload{}).Where("workload_id = ?", id).Count(&count).Error
	return count > 0, err
}

func (s *Storage) CycleIDsForWorkloads(ctx context.Context, ids []string) ([]string, error) {
	var cycles []string
	err := s.db.WithContext(ctx).Model(&models.CycleWorkload{}).Where("workload_id IN ?", ids).Distinct().Pluck("cycle_id", &cycles).Error
	return cycles, err
}

func (s *Storage) CycleWorkloads(ctx context.Context, ids []string) ([]models.CycleWorkload, error) {
	var links []models.CycleWorkload
	if len(ids) == 0 {
		return nil, nil
	}
	err := s.db.WithContext(ctx).Where("cycle_id IN ?", ids).Order("workload_id").Find(&links).Error
	return links, err
}

func (s *Storage) LinkCycleWorkload(ctx context.Context, links []models.CycleWorkload) error {
	return s.db.WithContext(ctx).Create(&links).Error
}

func (s *Storage) CycleEvents(ctx context.Context, ids []string) ([]models.Event, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	var events []models.Event
	err := s.events(ctx).Where("events.cycle_id IN ?", ids).Find(&events).Error
	return events, err
}

func (s *Storage) SaveCycle(ctx context.Context, cycle *models.Cycle) error {
	db := s.db.WithContext(ctx)
	if cycle.Revision == 1 {
		return db.Create(cycle).Error
	}
	return db.Select("Revision", "Schedule", "Resources", "Confirmed").Updates(cycle).Error
}

func (s *Storage) RemoveCycleEvents(ctx context.Context, cycleID string) error {
	db := s.db.WithContext(ctx)
	events := db.Model(&models.Event{}).Select("id").Where("cycle_id = ?", cycleID)
	if err := db.Exec(`UPDATE changes SET status = ?, reviewer_id = 'schedula', decided_at = now(),
		decision = 'Заявка закрыта при снятии цикла с расписания' WHERE status = ? AND event_id IN (?)`,
		enums.ChangeStatus_CHANGE_STATUS_REJECTED, enums.ChangeStatus_CHANGE_STATUS_PENDING, events).Error; err != nil {
		return err
	}
	return db.Where("cycle_id = ?", cycleID).Delete(&models.Event{}).Error
}

func (s *Storage) RemoveCycle(ctx context.Context, id string) error {
	db := s.db.WithContext(ctx)
	if err := db.Where("cycle_id = ?", id).Delete(&models.CycleWorkload{}).Error; err != nil {
		return err
	}
	return db.Where("id = ?", id).Delete(&models.Cycle{}).Error
}

func (s *Storage) CycleOccupancy(ctx context.Context, from, to time.Time, groups []string) ([]models.Event, error) {
	if len(groups) == 0 {
		return nil, nil
	}
	var events []models.Event
	query := s.events(ctx).Where("events.date BETWEEN ? AND ? AND events.status IN ?", from, to,
		[]enums.EventStatus{enums.EventStatus_EVENT_STATUS_PUBLISHED, enums.EventStatus_EVENT_STATUS_DRAFT})
	err := matchingResources(query, groups, nil, nil).Find(&events).Error
	return events, err
}

func (s *Storage) CycleReservations(ctx context.Context, dates []time.Time, groups, instructors []string, includeOrdinary bool) ([]models.Event, error) {
	var events []models.Event
	query := s.db.WithContext(ctx).Model(&models.Event{}).Select("id", "type", "subject_id", "department_id", "date", "audiences", "cycle_id", "series_id", "start_minute", "duration_minutes", "instructor_id", "other_instructors").
		Where("date IN ? AND status IN ?", dates,
			[]enums.EventStatus{enums.EventStatus_EVENT_STATUS_PUBLISHED, enums.EventStatus_EVENT_STATUS_DRAFT})
	if !includeOrdinary {
		query = query.Where("type IN ?", []enums.EventType{enums.EventType_EVENT_TYPE_CYCLE, enums.EventType_EVENT_TYPE_CLINICAL_CYCLE})
	}
	err := matchingResources(query, groups, instructors, nil).Find(&events).Error
	return events, err
}
