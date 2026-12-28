package service

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/notification/service"
)

func (s *Service) previewAlerts(ctx context.Context, directory AlertDirectory, key string) ([]*pb.PublishRequest, error) {
	load := func() ([]models.Event, int, error) {
		lessons, err := s.store.PreviewLessons(ctx, key)
		if err != nil {
			return nil, 0, err
		}
		now := time.Now()
		events := make([]models.Event, 0, len(lessons))
		var previous int
		for _, lesson := range lessons {
			if !lesson.Timed() || !eventEnd(lesson.Event, s.location).After(now) {
				continue
			}
			if lesson.Previous {
				previous++
			}
			events = append(events, lesson.Event)
		}
		return events, previous, nil
	}
	events, _, err := load()
	if err != nil || len(events) == 0 {
		return nil, err
	}
	people, err := loadAlertParticipants(ctx, directory, events)
	if err != nil {
		return nil, err
	}
	events, previous, err := load()
	if err != nil {
		return nil, err
	}
	if err := people.loadMemberships(ctx, s.store, events); err != nil {
		return nil, err
	}
	type assignment struct{ user, event string }
	type transition struct{ before, after *models.Event }
	changes := map[assignment]transition{}
	for i := range events {
		e := &events[i]
		for id := range people.ids(*e) {
			key := assignment{id, e.ID}
			change := changes[key]
			if i < previous {
				change.before = e
			} else {
				change.after = e
			}
			changes[key] = change
		}
	}
	byUser := lessonSummaries{}
	for key, change := range changes {
		before, after := change.before, change.after
		label := "Предварительное расписание на"
		if after == nil {
			label, after = "Снято с предварительного расписания ·", before
		} else if before != nil {
			if before.Date.Equal(*after.Date) && *before.StartMinute == *after.StartMinute &&
				before.DurationMinutes == after.DurationMinutes && before.Type == after.Type && before.SubjectID == after.SubjectID {
				continue
			}
			label = "Изменено предварительное расписание ·"
		}
		byUser.add(key.user, label, *after.Date, eventEnd(*after, s.location))
	}
	return byUser.alerts(), nil
}
