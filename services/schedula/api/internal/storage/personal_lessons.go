package storage

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

// Check only the fields needed to resolve teaching assignments and subgroup membership.
func (s *Storage) HasPersonalLessons(ctx context.Context, scope *PersonalCalendar, since time.Time, visible func(models.Event) bool) (bool, error) {
	q := scope.filter(s.db.WithContext(ctx).Model(&models.Event{})).
		Select("date", "instructor_id", "other_instructors", "audiences", "type", "subject_id", "department_id").
		Where("status = ? AND date >= ? AND start_minute IS NOT NULL AND duration_minutes > 0", scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED, since).
		Where("EXTRACT(ISODOW FROM events.date) <> 7 AND NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)")
	if len(scope.Groups) == 0 {
		q = q.Limit(1)
	}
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
