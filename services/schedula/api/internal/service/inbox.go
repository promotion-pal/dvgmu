package service

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
	en "fesmu/contract/schedula/enum"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func slotLabel(e models.Event) string {
	if e.Status == cancelled {
		return "Занятие отменено"
	}
	if e.Date == nil || e.StartMinute == nil {
		return ""
	}
	rooms := []string{}
	for _, use := range e.RoomUses() {
		name := strings.TrimSpace(use.Room.Site.Name + " " + use.Room.Name)
		if use.Room.Remote() {
			name = "Дистанционно"
		}
		if name != "" {
			rooms = append(rooms, name)
		}
	}
	if len(rooms) == 0 && e.MeetingPoint != "" {
		rooms = append(rooms, e.MeetingPoint)
	}
	at := *e.StartMinute
	return strings.TrimSpace(fmt.Sprintf("%s %02d:%02d–%02d:%02d %s", e.Date.Format("02.01.2006"), at/60, at%60, e.EndMinute()/60, e.EndMinute()%60, strings.Join(rooms, ", ")))
}

func (s *Service) ChangeAlerts(directory AlertDirectory) inboxdelivery.Resolve {
	return func(ctx context.Context, job inboxdelivery.Event) ([]*pb.PublishRequest, error) {
		if job.Target == "publication" {
			return s.publicationAlerts(ctx, directory, job.Key)
		}
		c, err := s.store.Change(ctx, job.Target)
		if err != nil {
			return nil, err
		}
		if strings.HasPrefix(job.Key, "review:") {
			return s.reviewAlerts(ctx, directory, c, job.Key)
		}
		if c.Status != approved && c.Status != rejected {
			return nil, nil
		}
		alerts := map[string]*pb.PublishRequest{}
		if c.Status == approved && c.Before.Status != draft && (c.After.Status == published || c.After.Status == cancelled) {
			if err := s.lessonAlerts(ctx, directory, c, alerts); err != nil {
				return nil, err
			}
		}
		if msg := alerts[c.AuthorID]; msg != nil && c.ReviewerID != "" && c.ReviewerID != c.AuthorID {
			msg.CurrentSlot = "Заявка согласована · " + msg.CurrentSlot
		} else if msg == nil {
			decision, err := decisionAlert(ctx, directory, c)
			if err != nil {
				return nil, err
			}
			if decision != nil {
				alerts[c.AuthorID] = decision
			}
		}
		var result []*pb.PublishRequest
		for _, id := range slices.Sorted(maps.Keys(alerts)) {
			msg := alerts[id]
			if len(msg.PreviousSlot)+len(msg.CurrentSlot) > 2048 {
				msg.PreviousSlot, msg.CurrentSlot = "", "Откройте расписание, чтобы посмотреть изменения"
			}
			result = append(result, msg)
		}
		return result, nil
	}
}

func (s *Service) lessonAlerts(ctx context.Context, directory AlertDirectory, c models.Change, alerts map[string]*pb.PublishRequest) error {
	after := c.CycleEvents
	if len(after) == 0 {
		after = []models.Event{c.After}
	}
	ids := make([]string, len(after))
	for i, e := range after {
		ids[i] = e.ID
	}
	current, err := s.store.CurrentChangeEvents(ctx, ids)
	if err != nil {
		return err
	}
	var events []models.Event
	for i, e := range after {
		if current[e.ID] != e.Revision || !e.Timed() || onSunday(e) {
			continue
		}
		old := c.Before
		if i > 0 {
			// A cycle move retains each day's teachers and shifts every start by the same amount.
			if i >= len(c.SeriesDates) || !c.Before.Timed() || !c.After.Timed() {
				return fmt.Errorf("incomplete cycle move snapshot")
			}
			day, err := time.Parse(time.DateOnly, c.SeriesDates[i])
			if err != nil {
				return err
			}
			old = e
			old.Date = &day
			old.StartMinute = new(*e.StartMinute + *c.Before.StartMinute - *c.After.StartMinute)
		}
		events = append(events, old, e)
	}
	type schedule struct{ previous, next []models.Event }
	byUser := map[string]*schedule{}
	err = s.participants(ctx, directory, events, func(id string, i int) {
		if byUser[id] == nil {
			byUser[id] = &schedule{}
		}
		entry := byUser[id]
		if i%2 == 0 {
			entry.previous = append(entry.previous, events[i])
		} else if events[i].Status == published {
			entry.next = append(entry.next, events[i])
		}
	})
	if err != nil {
		return err
	}
	for id, entry := range byUser {
		var change models.Change
		if len(entry.previous) > 0 {
			change.Before = entry.previous[0]
		}
		target := "day"
		day := change.Before.Date
		before, text := lessonLabel(entry.previous), lessonLabel(entry.next)
		if len(entry.next) == 0 {
			change.CycleEvents = entry.previous
			text = "Занятие больше не входит в ваше расписание"
			if c.After.Status == cancelled {
				text = "Занятие отменено"
			}
		} else {
			change.After, change.CycleEvents = entry.next[0], entry.next
			target, day = change.After.ID, change.After.Date
			switch c.Type {
			case en.ChangeType_CHANGE_TYPE_INSTRUCTOR:
				before = slotLabel(c.Before)
				text = "Замена преподавателя · " + text
			case slotChange:
				text = "Добавлено занятие · " + text
			}
		}
		title := change.After.Title()
		if title == "" {
			title = change.Before.Title()
		}
		if title != "" {
			text = title + " · " + text
		}
		alerts[id] = &pb.PublishRequest{
			RecipientUuid: id, ArchiveAt: scheduleDeadline(change, s.location), TargetId: target, Period: day.Format(time.DateOnly),
			Kind: pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE, PreviousSlot: before, CurrentSlot: text,
		}
	}
	return nil
}

func lessonLabel(events []models.Event) string {
	if len(events) == 0 {
		return ""
	}
	label := slotLabel(events[0])
	if len(events) == 1 {
		return label
	}
	return fmt.Sprintf("%s · цикл до %s (%d занятий)", label, events[len(events)-1].Date.Format("02.01.2006"), len(events))
}

func eventEnd(e models.Event, location *time.Location) time.Time {
	y, m, d := e.Date.Date()
	return time.Date(y, m, d, 0, int(e.EndMinute()), 0, 0, location)
}

// Calendar dates represent a local teaching day, not a UTC instant.
func scheduleDeadline(c models.Change, location *time.Location) *timestamppb.Timestamp {
	event := c.After
	if event.Status == cancelled || !event.Timed() {
		event = c.Before
	}
	var last time.Time
	for _, e := range append([]models.Event{event}, c.CycleEvents...) {
		if !e.Timed() {
			continue
		}
		end := eventEnd(e, location)
		if end.After(last) {
			last = end
		}
	}
	if last.IsZero() {
		return nil
	}
	return timestamppb.New(last)
}
