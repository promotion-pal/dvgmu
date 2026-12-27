package service

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (s *Service) publicationAlerts(ctx context.Context, directory AlertDirectory, job inboxdelivery.Event) ([]*pb.PublishRequest, error) {
	withdrawn := job.Target == "withdrawal"
	load := s.store.Publications
	if withdrawn {
		load = s.store.Withdrawals
	}
	events, err := load(ctx, job.Key)
	if err != nil {
		return nil, err
	}
	if withdrawn {
		changes, err := s.store.WithdrawalChanges(ctx, job.Key)
		if err != nil {
			return nil, err
		}
		affected := make(map[string]bool, len(events))
		for _, e := range events {
			affected[e.ID] = true
		}
		for _, change := range changes {
			pairs, err := changeLessonPairs(change)
			if err != nil {
				return nil, err
			}
			for pair := range slices.Chunk(pairs, 2) {
				if affected[pair[0].ID] {
					events = append(events, pair[0])
				}
			}
		}
	}
	upcoming := func(events []models.Event) []models.Event {
		now := time.Now()
		return slices.DeleteFunc(events, func(e models.Event) bool {
			return !e.Timed() || onSunday(e) || !eventEnd(e, s.location).After(now)
		})
	}
	events = upcoming(events)
	if len(events) == 0 {
		return nil, nil
	}
	people, err := loadAlertParticipants(ctx, directory, events)
	if err != nil {
		return nil, err
	}
	if !withdrawn {
		events, err = s.store.Publications(ctx, job.Key)
		if err != nil {
			return nil, err
		}
		events = upcoming(events)
	}
	if err := people.loadMemberships(ctx, s.store, events); err != nil {
		return nil, err
	}
	type summary struct {
		first, last, end time.Time
		count            int
	}
	byUser := map[string]summary{}
	// Prefer the last published slot. Prior slots only add participants missing from it.
	type assignment struct{ user, event string }
	counted := map[assignment]bool{}
	for _, e := range events {
		for id := range people.ids(e) {
			if withdrawn {
				key := assignment{id, e.ID}
				if counted[key] {
					continue
				}
				counted[key] = true
			}
			batch := byUser[id]
			if batch.count == 0 || e.Date.Before(batch.first) {
				batch.first = *e.Date
			}
			if e.Date.After(batch.last) {
				batch.last = *e.Date
			}
			batch.count++
			if end := eventEnd(e, s.location); end.After(batch.end) {
				batch.end = end
			}
			byUser[id] = batch
		}
	}
	var alerts []*pb.PublishRequest
	for _, id := range slices.Sorted(maps.Keys(byUser)) {
		batch := byUser[id]
		dates := batch.first.Format("02.01.2006")
		if !batch.first.Equal(batch.last) {
			dates += " – " + batch.last.Format("02.01.2006")
		}
		text := fmt.Sprintf("Опубликовано расписание на %s · занятий %d", dates, batch.count)
		if withdrawn {
			text = fmt.Sprintf("Снято с расписания · %s · занятий %d", dates, batch.count)
		}
		alerts = append(alerts, &pb.PublishRequest{
			Kind: pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE, RecipientUuid: id,
			TargetId: "day", Period: batch.first.Format(time.DateOnly), ArchiveAt: timestamppb.New(batch.end),
			CurrentSlot: text,
		})
	}
	return alerts, nil
}
