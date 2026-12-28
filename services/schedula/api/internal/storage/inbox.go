package storage

import (
	"context"

	"dvgmu/schedula/internal/domain/models"
	en "fesmu/contract/schedula/enum"
)

func (s *Storage) Publications(ctx context.Context, key string) ([]models.Event, error) {
	var events []models.Event
	err := s.db.WithContext(ctx).Model(&models.Event{}).
		Select("events.id, events.date, events.start_minute, events.duration_minutes, events.instructor_id, events.other_instructors, events.audiences").
		Joins("JOIN inbox_publications p ON p.event_id = events.id AND p.revision = events.revision").
		Where("p.event_key = ? AND events.status = ?", key, en.EventStatus_EVENT_STATUS_PUBLISHED).
		Where("NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)").
		Order(eventOrder).Find(&events).Error
	return events, err
}

type PreviewLesson struct {
	models.Event
	Previous bool
}

func (s *Storage) PreviewLessons(ctx context.Context, key string) ([]PreviewLesson, error) {
	var lessons []PreviewLesson
	err := s.db.WithContext(ctx).Raw(`WITH batch AS NOT MATERIALIZED (
			SELECT * FROM inbox_previews WHERE event_key = ?
		)
		SELECT true AS previous, p.event_id AS id, p.date, p.start_minute, p.duration_minutes, p.subject_id, p.type, p.audiences
		FROM batch p
		WHERE p.date IS NOT NULL AND NOT EXISTS (
			SELECT 1 FROM events e WHERE e.id = p.event_id AND e.status IN ?
			AND e.audiences @> jsonb_build_array(jsonb_build_object('Group', p.group_name))
		)
		UNION ALL
		SELECT false, events.id, events.date, events.start_minute, events.duration_minutes, events.subject_id, events.type,
			(SELECT jsonb_agg(a) FROM jsonb_array_elements(events.audiences) a WHERE a->>'Group' = v.group_name)
		FROM batch p JOIN unassigned_visibility v USING (event_id, group_name)
		JOIN events ON events.id = v.event_id AND events.revision = v.revision
		WHERE events.status = ? AND events.deleted_at IS NULL AND `+unassignedEventSQL+`
		ORDER BY previous DESC`,
		key, []en.EventStatus{en.EventStatus_EVENT_STATUS_PUBLISHED, en.EventStatus_EVENT_STATUS_CANCELLED}, en.EventStatus_EVENT_STATUS_DRAFT).Scan(&lessons).Error
	return lessons, err
}

func (s *Storage) Withdrawals(ctx context.Context, key string) ([]models.Event, error) {
	var events []models.Event
	err := s.db.WithContext(ctx).Unscoped().Table("inbox_withdrawals").
		Select("event_id AS id, date, start_minute, duration_minutes, instructor_id, other_instructors, audiences").
		Where("event_key = ?", key).Order("date, start_minute, event_id").Find(&events).Error
	return events, err
}

func (s *Storage) WithdrawalChanges(ctx context.Context, key string) ([]models.Change, error) {
	var changes []models.Change
	err := s.db.WithContext(ctx).Select("before", "after", "series_dates", "cycle_events").
		Where("id IN (SELECT unnest(pending_changes) FROM inbox_withdrawals WHERE event_key = ?)", key).
		Order("decided_at, id").Find(&changes).Error
	return changes, err
}

func (s *Storage) ReplayDepartures(ctx context.Context, changeID string) (bool, error) {
	var replay bool
	err := s.db.WithContext(ctx).Table("inbox_outbox").Select("replay_departures").
		Where("event_key = ?", "change:"+changeID).Scan(&replay).Error
	return replay, err
}

func (s *Storage) CurrentChangeEvents(ctx context.Context, ids []string) (map[string]models.Event, error) {
	var events []models.Event
	err := s.db.WithContext(ctx).Select("id", "revision", "date", "instructor_id", "other_instructors", "audiences").
		Where("id IN ? AND status IN ?", ids, []en.EventStatus{en.EventStatus_EVENT_STATUS_PUBLISHED, en.EventStatus_EVENT_STATUS_CANCELLED}).
		Where("status = ? OR NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)", en.EventStatus_EVENT_STATUS_CANCELLED).
		Find(&events).Error
	if err != nil {
		return nil, err
	}
	current := make(map[string]models.Event, len(events))
	for _, e := range events {
		current[e.ID] = e
	}
	return current, nil
}
