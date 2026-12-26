package storage

import (
	"context"
	"time"

	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

func (s *Storage) unassignedLessons(ctx context.Context, groups []string) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.Event{}).
		Joins("JOIN unassigned_visibility v ON v.event_id = events.id AND v.revision = events.revision").
		Joins("CROSS JOIN LATERAL jsonb_array_elements(NULLIF(events.audiences, 'null'::jsonb)) WITH ORDINALITY AS a(value, position)").
		Where("v.group_name IN ? AND v.group_name = a.value ->> 'Group'", groups).
		Where("events.status = ?", scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
		Where(unassignedEventSQL).
		Group("events.id").
		Select("events.id, events.subject_id, events.type, events.date, events.start_minute, events.duration_minutes, jsonb_agg(a.value ORDER BY a.position) AS audiences")
}

func (s *Storage) UnassignedLessons(ctx context.Context, groups []string, from, to time.Time) ([]models.Event, error) {
	var events []models.Event
	err := s.unassignedLessons(ctx, groups).Where("events.date BETWEEN ? AND ?", from, to).Preload("Subject").Find(&events).Error
	return events, err
}

// Check only the fields needed to resolve teaching assignments and subgroup membership.
func (s *Storage) HasPersonalLessons(ctx context.Context, scope *PersonalCalendar, since time.Time, visible func(models.Event) bool) (bool, error) {
	q := scope.filter(s.db.WithContext(ctx).Model(&models.Event{})).
		Select("date", "instructor_id", "other_instructors", "audiences", "type", "subject_id", "department_id").
		Where("status = ? AND date >= ? AND start_minute IS NOT NULL AND duration_minutes > 0", scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED, since).
		Where("EXTRACT(ISODOW FROM events.date) <> 7 AND NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)")
	if len(scope.Groups) == 0 {
		q = q.Limit(1)
	}
	found, err := hasVisibleLesson(q, visible)
	if found || err != nil || len(scope.Groups) == 0 {
		return found, err
	}
	return hasVisibleLesson(s.unassignedLessons(ctx, scope.Groups).Where("events.date >= ?", since), visible)
}

func hasVisibleLesson(q *gorm.DB, visible func(models.Event) bool) (bool, error) {
	rows, err := q.Rows()
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var event models.Event
		if err := q.ScanRows(rows, &event); err != nil {
			return false, err
		}
		if visible(event) {
			return true, nil
		}
	}
	return false, rows.Err()
}
