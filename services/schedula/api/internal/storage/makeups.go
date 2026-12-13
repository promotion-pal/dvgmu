package storage

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
	enums "fesmu/contract/schedula/enum"
)

func (s *Storage) DepartmentMakeups(ctx context.Context, term string, department int32) ([]models.Event, error) {
	var events []models.Event
	query := s.events(ctx).Where("events.subject_id IS NULL AND events.term_id = ? AND events.department_id = ? AND events.status = ?",
		term, department, enums.EventStatus_EVENT_STATUS_PUBLISHED)
	err := query.Find(&events).Error
	return events, err
}

func (s *Storage) InstructorGroups(ctx context.Context, term, instructor string) ([]string, error) {
	var groups []string
	query := s.db.WithContext(ctx).Model(&models.Event{}).
		Where("events.term_id = ? AND events.status IN ? AND events.subject_id IS NOT NULL", term,
			[]enums.EventStatus{enums.EventStatus_EVENT_STATUS_DRAFT, enums.EventStatus_EVENT_STATUS_PUBLISHED})
	err := matchingResources(query, nil, []string{instructor}, nil).
		Joins("CROSS JOIN LATERAL jsonb_array_elements(events.audiences) a").
		Select("DISTINCT a->>'Group' AS code").Order("code").Scan(&groups).Error
	return groups, err
}

func (s *Storage) StudentMakeups(ctx context.Context, from time.Time, groups []string) ([]models.Event, error) {
	var events []models.Event
	lessons := matchingResources(s.db.WithContext(ctx).Model(&models.Event{}), groups, nil, nil).
		Where("events.status = ? AND events.subject_id IS NOT NULL", enums.EventStatus_EVENT_STATUS_PUBLISHED).
		Select(`events.term_id, jsonb_array_elements_text(jsonb_build_array(events.instructor_id) ||
			COALESCE(NULLIF(events.other_instructors, 'null'::jsonb), '[]'::jsonb))`)
	err := s.events(ctx).Where("events.subject_id IS NULL AND events.date >= ? AND events.status = ?", from, enums.EventStatus_EVENT_STATUS_PUBLISHED).
		Where("NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)").
		Where("(events.term_id, events.instructor_id) IN (?)", lessons).Find(&events).Error
	return events, err
}

func (s *Storage) StudentLessons(ctx context.Context, dates []time.Time, groups []string) ([]models.Event, error) {
	var events []models.Event
	err := matchingResources(s.occupied(ctx, dates, false), groups, nil, nil).Find(&events).Error
	return events, err
}
