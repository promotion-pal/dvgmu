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

func freeSeats(event models.Event, room models.Room, occupied []models.Event) (int32, bool) {
	changes := map[int32]int64{}
	for _, o := range occupied {
		if o.ID == event.ID && event.ID != "" || o.Status == cancelled || !o.Timed() || !o.Date.Equal(*event.Date) {
			continue
		}
		use, ok := o.RoomUse(room.ID)
		if !ok || !intersects(*event.StartMinute, event.EndMinute(), *o.StartMinute, o.EndMinute()) {
			continue
		}
		if room.Capacity <= 0 || use.Seats <= 0 {
			return 0, false
		}
		changes[max(*o.StartMinute, *event.StartMinute)] += int64(use.Seats)
		changes[min(o.EndMinute(), event.EndMinute())] -= int64(use.Seats)
	}
	var used, peak int64
	for _, minute := range slices.Sorted(maps.Keys(changes)) {
		used += changes[minute]
		peak = max(peak, used)
	}
	return int32(max(0, int64(room.Capacity)-peak)), true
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

func roomParts(event models.Event) []models.Event {
	if len(event.Allocations) == 0 {
		return []models.Event{event}
	}
	parts := make([]models.Event, 0, len(event.Allocations))
	for _, a := range event.Allocations {
		part := event
		part.RoomID, part.Room, part.ExpectedAttendance, part.Allocations = &a.RoomID, a.Room, a.Seats, nil
		parts = append(parts, part)
	}
	return parts
}

func (c catalog) check(event models.Event, occupied []models.Event) []*pb.Issue {
	return c.checkSlot(event, occupied, false)
}

func (c catalog) checkSlot(event models.Event, occupied []models.Event, departmentMove bool) []*pb.Issue {
	if len(event.Allocations) == 0 && !slices.ContainsFunc(occupied, func(e models.Event) bool { return len(e.Allocations) > 0 }) {
		return c.checkRoom(event, occupied, departmentMove)
	}
	var others []models.Event
	for _, e := range occupied {
		others = append(others, roomParts(e)...)
	}
	var issues []*pb.Issue
	seen := map[[3]string]bool{}
	var seats int64
	for _, part := range roomParts(event) {
		seats += int64(part.ExpectedAttendance)
		if len(event.Allocations) > 0 && part.Room.Capacity <= 0 {
			issues = append(issues, &pb.Issue{Type: enums.IssueType_ISSUE_TYPE_CAPACITY, Event: event.Reference(), Message: "Неизвестна вместимость аудитории " + part.Room.Name})
		}
		for _, issue := range c.checkRoom(part, others, departmentMove) {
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
