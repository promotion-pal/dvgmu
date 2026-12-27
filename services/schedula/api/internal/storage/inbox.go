package storage

import (
	"context"

	"dvgmu/schedula/internal/domain/models"
	en "fesmu/contract/schedula/enum"
)

func (s *Storage) Publications(ctx context.Context, key string) ([]models.Event, error) {
	var events []models.Event
	err := s.db.WithContext(ctx).Model(&models.Event{}).
		Joins("JOIN inbox_publications p ON p.event_id = events.id AND p.revision = events.revision").
		Where("p.event_key = ? AND events.status = ?", key, en.EventStatus_EVENT_STATUS_PUBLISHED).
		Where("NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)").
		Order(eventOrder).Find(&events).Error
	return events, err
}

func (s *Storage) CurrentChangeEvents(ctx context.Context, ids []string) (map[string]int32, error) {
	var events []models.Event
	err := s.db.WithContext(ctx).Select("id", "revision").
		Where("id IN ? AND status IN ?", ids, []en.EventStatus{en.EventStatus_EVENT_STATUS_PUBLISHED, en.EventStatus_EVENT_STATUS_CANCELLED}).
		Where("status = ? OR NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)", en.EventStatus_EVENT_STATUS_CANCELLED).
		Find(&events).Error
	if err != nil {
		return nil, err
	}
	current := make(map[string]int32, len(events))
	for _, e := range events {
		current[e.ID] = e.Revision
	}
	return current, nil
}
