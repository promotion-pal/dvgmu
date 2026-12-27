package service

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (s *Service) publicationAlerts(ctx context.Context, directory AlertDirectory, key string) ([]*pb.PublishRequest, error) {
	events, err := s.store.Publications(ctx, key)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	events = slices.DeleteFunc(events, func(e models.Event) bool {
		return !e.Timed() || onSunday(e) || !eventEnd(e, s.location).After(now)
	})
	type summary struct {
		first, last, end time.Time
		count            int
	}
	byUser := map[string]summary{}
	err = s.participants(ctx, directory, events, func(id string, i int) {
		e := events[i]
		batch := byUser[id]
		if batch.count == 0 {
			batch.first = *e.Date
		}
		batch.last = *e.Date
		batch.count++
		if end := eventEnd(e, s.location); end.After(batch.end) {
			batch.end = end
		}
		byUser[id] = batch
	})
	if err != nil {
		return nil, err
	}
	var alerts []*pb.PublishRequest
	for _, id := range slices.Sorted(maps.Keys(byUser)) {
		batch := byUser[id]
		dates := batch.first.Format("02.01.2006")
		if !batch.first.Equal(batch.last) {
			dates += " – " + batch.last.Format("02.01.2006")
		}
		alerts = append(alerts, &pb.PublishRequest{
			Kind: pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE, RecipientUuid: id,
			TargetId: "day", Period: batch.first.Format(time.DateOnly), ArchiveAt: timestamppb.New(batch.end),
			CurrentSlot: fmt.Sprintf("Опубликовано расписание на %s · занятий %d", dates, batch.count),
		})
	}
	return alerts, nil
}
