package service

import (
	"slices"
	"strconv"
	"testing"

	"dvgmu/schedula/internal/domain/models"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestDayIndexIncludesAllRelatedResourcesOnceInOrder(t *testing.T) {
	events := []models.Event{
		{ID: "unrelated", InstructorID: "other", RoomID: new("c")},
		{ID: "room", Allocations: []models.EventRoom{{RoomID: "a"}, {RoomID: "b"}}},
		{ID: "teacher", InstructorID: "other", OtherInstructors: []string{"second"}},
		{ID: "group", Audiences: []models.Audience{{Group: "301", Subgroup: "2"}}},
		{ID: "combined", InstructorID: "first", RoomID: new("b"), Audiences: []models.Audience{{Group: "301"}}},
	}
	index := indexDay(events)
	buffer := index.relatedEvents(models.Event{
		InstructorID: "first", OtherInstructors: []string{"second"},
		Audiences:   []models.Audience{{Group: "301", Subgroup: "1"}},
		Allocations: []models.EventRoom{{RoomID: "d"}, {RoomID: "b"}},
	}, nil)
	if !slices.EqualFunc(buffer, events[1:], func(a, b models.Event) bool { return a.ID == b.ID }) {
		t.Fatalf("unexpected candidates: %v", buffer)
	}
	buffer = index.relatedEvents(models.Event{RoomID: new("c")}, buffer)
	if len(buffer) != 1 || buffer[0].ID != "unrelated" {
		t.Fatalf("stale candidates after switching rooms: %v", buffer)
	}
}

func BenchmarkChangeRoomSlots(b *testing.B) {
	day, _ := date("2026-12-07")
	event := models.Event{
		ID: "source", Date: &day, StartMinute: new(int32(510)), DurationMinutes: 100,
		InstructorID: "teacher", Audiences: []models.Audience{{Group: "301"}}, ExpectedAttendance: 20,
	}
	rooms := make([]models.Room, 25)
	for i := range rooms {
		rooms[i] = models.Room{ID: strconv.Itoa(i), Capacity: 40, OpensAt: 480, ClosesAt: 1140}
	}
	occupied := make([]models.Event, 100)
	for i := range occupied {
		id := strconv.Itoa(i)
		room := rooms[i%len(rooms)]
		occupied[i] = models.Event{
			ID: id, Date: &day, StartMinute: new(int32(510 + i/len(rooms)*120)), DurationMinutes: 100,
			InstructorID: id, Audiences: []models.Audience{{Group: id}}, RoomID: &room.ID, Room: room,
		}
	}
	occupied[0].Allocations = []models.EventRoom{{RoomID: rooms[0].ID, Room: rooms[0]}, {RoomID: "extra", Room: models.Room{ID: "extra"}}}
	in := &rpc.ChangeOptionsFetchRequest{Type: enums.ChangeType_CHANGE_TYPE_MOVE}
	b.ReportAllocs()
	for b.Loop() {
		out := &rpc.ChangeOptionsFetchResponse{}
		catalog{}.changeRoomSlots(out, event, event, rooms, occupied, withDraftSlots, in)
		if len(out.Slots) == 0 {
			b.Fatal("no alternatives")
		}
	}
}
