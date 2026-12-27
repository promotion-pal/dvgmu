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
