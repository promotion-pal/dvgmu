package service

import (
	"fmt"
	"maps"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
)

func sharedAt(event, other models.Event) string {
	return fmt.Sprintf("%s/%s/%d/%d/%d/%d", other.ID, event.Date.Format(time.DateOnly), *event.StartMinute, event.DurationMinutes, *other.StartMinute, other.DurationMinutes)
}
func approvedShare(event, other models.Event, key string) bool {
	if len(event.SharedResources[key]) == 0 && len(other.SharedResources[key]) == 0 {
		return false
	}
	return slices.Contains(event.SharedResources[key], sharedAt(event, other)) || slices.Contains(other.SharedResources[key], sharedAt(other, event))
}

func roomOccupancy(event models.Event, room models.Room, occupied []models.Event) (free int32, known, atLimit bool) {
	type change struct{ seats, lessons int64 }
	changes := map[int32]change{}
	known = true
	for _, o := range occupied {
		if o.ID == event.ID && event.ID != "" || o.Status == cancelled || !o.Timed() || !o.Date.Equal(*event.Date) {
			continue
		}
		use, ok := o.RoomUse(room.ID)
		if !ok || !eventsOverlap(event, o) {
			continue
		}
		if room.Capacity <= 0 || use.Seats <= 0 {
			known = false
		}
		start, end := max(*o.StartMinute, *event.StartMinute), min(o.EndMinute(), event.EndMinute())
		in, out := changes[start], changes[end]
		in.seats += int64(use.Seats)
		in.lessons++
		out.seats -= int64(use.Seats)
		out.lessons--
		changes[start], changes[end] = in, out
	}
	var seats, lessons, peakSeats int64
	for _, minute := range slices.Sorted(maps.Keys(changes)) {
		seats += changes[minute].seats
		lessons += changes[minute].lessons
		peakSeats = max(peakSeats, seats)
		atLimit = atLimit || lessons >= 2
	}
	return int32(max(0, int64(room.Capacity)-peakSeats)), known, atLimit
}

func roomOccupancyBlocker(room models.Room, free int32, atLimit bool) string {
	if atLimit {
		return "Недоступна · " + roomLabel(room) + " · одновременно идут две пары"
	}
	if room.Capacity > 0 && free == 0 {
		return "Недоступна · " + roomLabel(room) + " · все места заняты"
	}
	return ""
}

func replacePrimaryRoom(before models.Event, room models.Room) []models.EventRoom {
	if len(before.Allocations) == 0 || room.Remote() {
		return nil
	}
	uses := slices.Clone(before.Allocations)
	if room.ID == before.Room.ID {
		return uses
	}
	primary := slices.IndexFunc(uses, func(a models.EventRoom) bool { return a.RoomID == before.Room.ID })
	existing := slices.IndexFunc(uses, func(a models.EventRoom) bool { return a.RoomID == room.ID })
	if existing >= 0 {
		uses[existing].Seats += uses[primary].Seats
		uses = slices.Delete(uses, primary, primary+1)
		if len(uses) == 1 {
			return nil
		}
	} else {
		uses[primary].RoomID, uses[primary].Room = room.ID, room
	}
	return uses
}

func expandRooms(events []models.Event) ([]models.Event, bool) {
	n := len(events)
	expanded := false
	for i := range events {
		if count := len(events[i].Allocations); count > 0 {
			n += count - 1
			expanded = true
		}
	}
	if !expanded {
		return events, false
	}
	parts := make([]models.Event, 0, n)
	for _, event := range events {
		if len(event.Allocations) == 0 {
			parts = append(parts, event)
			continue
		}
		for _, a := range event.Allocations {
			part := event
			part.RoomID, part.Room, part.ExpectedAttendance, part.Allocations = &a.RoomID, a.Room, a.Seats, nil
			parts = append(parts, part)
		}
	}
	return parts, true
}

func (c catalog) check(event models.Event, occupied []models.Event) []*pb.Issue {
	return c.checkSlot(event, occupied, slotScope{})
}

func (c catalog) checkSlot(event models.Event, occupied []models.Event, scope slotScope) []*pb.Issue {
	others, expanded := expandRooms(occupied)
	if len(event.Allocations) == 0 && !expanded {
		return c.checkRoom(event, occupied, scope)
	}
	var issues []*pb.Issue
	seen := map[[3]string]bool{}
	var seats int64
	parts, _ := expandRooms([]models.Event{event})
	for _, part := range parts {
		seats += int64(part.ExpectedAttendance)
		if len(event.Allocations) > 0 && part.Room.Capacity <= 0 {
			issues = append(issues, &pb.Issue{Type: enums.IssueType_ISSUE_TYPE_CAPACITY, Event: event.Reference(), Message: "Неизвестна вместимость помещения «" + roomLabel(part.Room) + "»"})
		}
		for _, issue := range c.checkRoom(part, others, scope) {
			key := [3]string{issue.Type.String(), issue.Message, issue.ConflictingEvent.GetId()}
			if !seen[key] {
				issues = append(issues, issue)
				seen[key] = true
			}
		}
	}
	if seats != int64(event.ExpectedAttendance) {
		issues = append(issues, &pb.Issue{Type: enums.IssueType_ISSUE_TYPE_CAPACITY, Event: event.Reference(), Message: "Распределение мест не соответствует числу участников"})
	}
	return issues
}
