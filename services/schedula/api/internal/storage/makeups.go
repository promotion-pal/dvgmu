package storage

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
	enums "fesmu/contract/schedula/enum"
)

func (s *Storage) MakeupPeriod(ctx context.Context, term models.Term, department, semester int32) (models.Term, error) {
	if term.AcademicYear == 0 {
		return term, nil
	}
	var dates struct{ First, Last *time.Time }
	err := s.db.WithContext(ctx).Raw(`SELECT min(p.date_from) AS first, max(p.date_to) AS last
 FROM course_plans p WHERE p.term_id = ? AND p.semester = ? AND p.deleted_at IS NULL
 AND p.disciplines @> jsonb_build_array(jsonb_build_object('DepartmentID', ?::integer))`, term.ID, semester, department).Scan(&dates).Error
	if err != nil {
		return term, err
	}
	if dates.First != nil && dates.Last != nil {
		term.DateFrom, term.DateTo = *dates.First, *dates.Last
	} else if semester == 1 {
		term.DateTo = term.DateFrom.AddDate(0, 5, -1)
	} else {
		term.DateFrom = term.DateFrom.AddDate(0, 5, 0)
	}
	return term, nil
}

func (s *Storage) DepartmentMakeups(ctx context.Context, term string, department, semester int32) ([]models.Event, error) {
	var events []models.Event
	query := s.events(ctx).Where("events.subject_id IS NULL AND events.term_id = ? AND events.department_id = ? AND events.status = ?",
		term, department, enums.EventStatus_EVENT_STATUS_PUBLISHED)
	if semester != 0 {
		query = query.Where("events.makeup_semester = ?", semester)
	}
	err := query.Find(&events).Error
	return events, err
}

func (s *Storage) InstructorGroups(ctx context.Context, term models.Term, instructor string, semester int32) ([]string, error) {
	var groups []string
	query := s.db.WithContext(ctx).Model(&models.Event{}).
		Where("events.term_id = ? AND events.status IN ? AND events.subject_id IS NOT NULL", term.ID,
			[]enums.EventStatus{enums.EventStatus_EVENT_STATUS_DRAFT, enums.EventStatus_EVENT_STATUS_PUBLISHED})
	if semester != 0 {
		query = query.Joins("JOIN terms t ON t.id = events.term_id").Where(eventSemester+" = ?", semester)
	}
	err := matchingResources(query, nil, []string{instructor}, nil).
		Joins("CROSS JOIN LATERAL jsonb_array_elements(events.audiences) a").
		Select("DISTINCT a->>'Group' AS code").Order("code").Scan(&groups).Error
	return groups, err
}

func (s *Storage) StudentMakeups(ctx context.Context, from time.Time, groups []string) ([]models.Event, error) {
	var events []models.Event
	lessons := matchingResources(s.db.WithContext(ctx).Model(&models.Event{}), groups, nil, nil).
		Where("events.status = ? AND events.subject_id IS NOT NULL", enums.EventStatus_EVENT_STATUS_PUBLISHED).
		Joins("JOIN terms t ON t.id = events.term_id").
		Select(`events.term_id, ` + eventSemester + `, jsonb_array_elements_text(jsonb_build_array(events.instructor_id) ||
			COALESCE(NULLIF(events.other_instructors, 'null'::jsonb), '[]'::jsonb))`)
	err := s.events(ctx).Where("events.subject_id IS NULL AND events.date >= ? AND events.status = ?", from, enums.EventStatus_EVENT_STATUS_PUBLISHED).
		Where("NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)").
		Where("(events.term_id, events.makeup_semester, events.instructor_id) IN (?)", lessons).Find(&events).Error
	return events, err
}

func (s *Storage) StudentLessons(ctx context.Context, dates []time.Time, groups []string) ([]models.Event, error) {
	var events []models.Event
	err := matchingResources(s.occupied(ctx, dates, false), groups, nil, nil).Find(&events).Error
	return events, err
}
