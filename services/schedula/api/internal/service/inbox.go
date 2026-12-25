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

type Roster func(context.Context, string, int32) ([]string, error)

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

func (s *Service) ChangeAlerts(roster Roster) inboxdelivery.Resolve {
	return func(ctx context.Context, job inboxdelivery.Event) ([]*pb.PublishRequest, error) {
		change, err := s.store.Change(ctx, job.Target)
		if err != nil {
			return nil, err
		}
		if change.Status != approved || change.After.Status == draft || change.Before.Status == draft {
			return nil, nil
		}
		return s.recipients(ctx, change, roster)
	}
}

func (s *Service) recipients(ctx context.Context, c models.Change, roster Roster) ([]*pb.PublishRequest, error) {
	recipients := map[string]bool{c.AuthorID: true}
	events := append([]models.Event{c.Before, c.After}, c.CycleEvents...)
	rosters := map[models.Audience][]string{}
	for _, e := range events {
		for _, id := range e.InstructorIDs() {
			recipients[id] = true
		}
		if e.Date == nil {
			continue
		}
		for _, a := range e.Audiences {
			key := models.Audience{Group: a.Group, Course: a.Course}
			people, ok := rosters[key]
			if !ok {
				var err error
				people, err = roster(ctx, a.Group, a.Course)
				if err != nil {
					return nil, err
				}
				rosters[key] = people
			}
			if a.Subgroup == "" {
				for _, id := range people {
					recipients[id] = true
				}
				continue
			}
			members, err := s.store.SubgroupMembershipsInRange(ctx, []string{a.Group}, *e.Date, *e.Date)
			if err != nil {
				return nil, err
			}
			for _, m := range members {
				if m.Subgroup == a.Subgroup && slices.Contains(people, m.StudentID) {
					recipients[m.StudentID] = true
				}
			}
		}
	}
	delete(recipients, "")
	before, after := slotLabel(c.Before), slotLabel(c.After)
	switch c.Type {
	case en.ChangeType_CHANGE_TYPE_INSTRUCTOR:
		after = "Замена преподавателя · " + after
	case en.ChangeType_CHANGE_TYPE_SLOT:
		after = "Добавлено занятие · " + after
	}
	if len(c.CycleEvents) > 1 {
		before = cycleLabel(before, c.SeriesDates)
		var dates []string
		for _, e := range c.CycleEvents {
			if e.Date != nil {
				dates = append(dates, e.Date.Format(time.DateOnly))
			}
		}
		after = cycleLabel(after, dates)
	}
	if c.After.Title() != "" {
		after = c.After.Title() + " · " + after
	}
	target := c.After.ID
	if target == "" && c.EventID != nil {
		target = *c.EventID
	}
	if target == "" {
		return nil, nil
	}
	var day string
	if c.After.Date != nil {
		day = c.After.Date.Format(time.DateOnly)
	} else if c.Before.Date != nil {
		day = c.Before.Date.Format(time.DateOnly)
	}
	archiveAt := scheduleDeadline(c, s.location)
	results := make([]*pb.PublishRequest, 0, len(recipients))
	for _, id := range slices.Sorted(maps.Keys(recipients)) {
		results = append(results, &pb.PublishRequest{RecipientUuid: id, ArchiveAt: archiveAt, TargetId: target, Period: day, Kind: pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE, PreviousSlot: before, CurrentSlot: after})
	}
	return results, nil
}

func cycleLabel(label string, dates []string) string {
	if len(dates) < 2 {
		return label
	}
	return fmt.Sprintf("%s · цикл до %s (%d занятий)", label, dates[len(dates)-1], len(dates))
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
		y, m, d := e.Date.Date()
		end := time.Date(y, m, d, 0, int(e.EndMinute()), 0, 0, location)
		if end.After(last) {
			last = end
		}
	}
	if last.IsZero() {
		return nil
	}
	return timestamppb.New(last)
}
