package grpc_test

import (
	"context"
	"crypto/rand"
	"net/http"
	"os"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	fund "fesmu/contract/facilities/service"
	api "fesmu/contract/facilities/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	enum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestRoomDirectoryPlacement(t *testing.T) {
	url := os.Getenv("FACILITIES_TEST_URL")
	token := os.Getenv("FACILITIES_TEST_TOKEN")
	if url == "" || token == "" {
		t.Skip("requires a disposable facilities service and FACILITIES_TEST_URL/TOKEN")
	}
	ctx := t.Context()
	headers := map[string]string{"Authorization": "Bearer " + token}
	store := storage.New(testDatabase(t)(t))
	s := service.New(store, time.UTC, func(context.Context) ([]service.Group, error) { return nil, nil }, "term")
	owner := api.NewRoomServiceClient(http.DefaultClient, url)
	id := rand.Text()
	legacy := &pb.Room{Id: id, Name: "Аудитория", Site: &pb.Site{Id: "main"}, Capacity: 40, OpensAt: 480, ClosesAt: 1200}
	if err := s.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Осень", DateFrom: "2026-09-01", DateTo: "2026-12-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Терапия"}},
		Sites:    []*pb.Site{{Id: "main", Name: "Главный", Address: "Адрес"}}, Rooms: []*pb.Room{legacy},
	}); err != nil {
		t.Fatal(err)
	}
	store.ConnectRooms(http.DefaultClient, url, token)
	if err := store.RefreshRooms(ctx); err != nil {
		t.Fatal(err)
	}
	record, err := owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: id}, headers))
	if err != nil || record.Msg.Room.GetCapacity() != 40 || record.Msg.Room.SiteId != "main" {
		t.Fatal(record, err)
	}
	update := func(room *fund.Room, rev int64) *fund.RoomRecord {
		t.Helper()
		saved, err := owner.RoomSave(ctx, signed(&fund.RoomSaveRequest{Room: room, ExpectedRevision: rev}, headers))
		if err != nil {
			t.Fatal(err)
		}
		return saved.Msg
	}
	room := update(&fund.Room{Id: rand.Text(), Name: "Партнёрская клиника", Ownership: fund.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL, Purpose: fund.RoomPurpose_ROOM_PURPOSE_TEACHING}, 0)
	roomID := room.Room.Id
	input := &pb.EventInput{TermId: "term", SubjectId: "subject", Type: enum.EventType_EVENT_TYPE_LECTURE, InstructorId: "teacher",
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, ExpectedAttendance: 20, RoomId: roomID, Date: "2026-11-24", StartMinute: new(int32(600)), DurationMinutes: 45}
	actor := service.Actor{ID: "scheduler", CanEdit: true, CanPublish: true}
	draft, err := s.Save(ctx, &rpc.EventSaveRequest{Details: input}, actor)
	if err != nil {
		t.Fatal(err)
	}
	publish := &rpc.EventPublishRequest{Id: draft[0].Id, Revision: draft[0].Revision}
	room.Room.Closures = []*fund.Closure{{DateFrom: "2026-11-23", DateTo: "2026-11-24", Reason: "Ремонт"}}
	room = update(room.Room, room.Revision)
	blocked, err := s.Publish(ctx, publish)
	if err != nil || len(blocked.Events) != 0 || !slices.ContainsFunc(blocked.Issues, func(i *pb.Issue) bool { return i.Type == enum.IssueType_ISSUE_TYPE_AVAILABILITY }) {
		t.Fatalf("publish after closure: %v %v", blocked, err)
	}
	if _, err := s.Save(ctx, &rpc.EventSaveRequest{Details: input}, actor); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("draft on last closed day: %v", err)
	}
	slots, err := s.Slots(ctx, &rpc.SlotsFetchRequest{Details: input, DateFrom: "2026-11-24", DateTo: "2026-11-25"}, true)
	if err != nil || len(slots.Slots) == 0 || slices.ContainsFunc(slots.Slots, func(slot *pb.Slot) bool { return slot.Date != "2026-11-25" }) {
		t.Fatalf("closure boundary: %v %v", slots, err)
	}
	work, err := s.SaveWorkload(ctx, &rpc.WorkloadItem{Id: "f9ef0165-7dcd-480a-abaf-f6b468cc812c", TermId: "term", SubjectId: "subject", Type: enum.EventType_EVENT_TYPE_LAB, InstructorId: "teacher", Audiences: input.Audiences, DateFrom: "2026-11-01", DateTo: "2026-12-15", HoursPerClass: 1, PlannedHours: 3})
	if err != nil {
		t.Fatal(err)
	}
	day := &rpc.WorkloadDay{WorkloadId: work.Id, Revision: work.Revision, ExpectedAttendance: 15, Date: input.Date, Repeat: &rpc.WorkloadRepeat{DateTo: "2026-12-01", Weekday: 2, Recurrence: enum.Recurrence_RECURRENCE_WEEKLY}}
	grid, err := s.WorkloadGrid(ctx, &rpc.WorkloadGridFetchRequest{Day: day, RoomId: roomID, StartMinute: 510})
	if err != nil || len(grid.Dates) != 2 || len(grid.Dates[0].Blockers) == 0 || len(grid.Dates[1].Blockers) != 0 {
		t.Fatal(grid, err)
	}
	place := &rpc.WorkloadPlaceRequest{Day: day, RoomId: roomID, StartMinute: 510, RequestId: "f9ef0165-7dcd-480a-abaf-f6b468cc812d", SelectedDates: []string{input.Date}}
	if _, err := s.PlaceWorkload(ctx, place, actor); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("closed placement: %v", err)
	}
	place.SelectedDates = []string{"2026-12-01"}
	if _, err := s.PlaceWorkload(ctx, place, actor); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveCatalog(ctx, &pb.Catalog{Bookings: []*pb.Booking{{Id: "exam", RoomId: roomID, Date: input.Date, StartMinute: 780, DurationMinutes: 45, Title: "Бронь"}}}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("closed booking: %v", err)
	}
	room.Room.Closures = nil
	room.Room.Capacity = new(int32(10))
	room = update(room.Room, room.Revision)
	issues, err := s.Check(ctx, draft[0].Id)
	if err != nil || !slices.ContainsFunc(issues, func(i *pb.Issue) bool { return i.Type == enum.IssueType_ISSUE_TYPE_CAPACITY }) {
		t.Fatal(issues, err)
	}
	room.Room.Capacity = nil
	room = update(room.Room, room.Revision)
	published, err := s.Publish(ctx, publish)
	if err != nil || len(published.Events) != 1 {
		t.Fatal(published, err)
	}
	visibility := func(want bool) {
		t.Helper()
		c, err := s.Catalog(ctx, false)
		if err != nil || slices.ContainsFunc(c.Rooms, func(r *pb.Room) bool { return r.Id == roomID }) != want {
			t.Fatalf("catalog: %v %v", c, err)
		}
	}
	archive := func(state bool) {
		t.Helper()
		r, err := owner.RoomArchive(ctx, signed(&fund.RoomArchiveRequest{Id: roomID, ExpectedRevision: room.Revision, Archived: state}, headers))
		if err != nil {
			t.Fatal(err)
		}
		room = r.Msg
	}
	archive(true)
	visibility(false)
	history, err := s.PublicSchedule(ctx, &pb.ScheduleFilter{DateFrom: input.Date})
	if err != nil || len(history.Events) != 1 || history.Events[0].Room != "Партнёрская клиника" {
		t.Fatal(history, err)
	}
	archive(false)
	visibility(true)
	room.Room.Purpose = fund.RoomPurpose_ROOM_PURPOSE_NON_TEACHING
	update(room.Room, room.Revision)
	visibility(false)
	legacy.Name = "Новое название"
	if err := s.SaveCatalog(ctx, &pb.Catalog{Rooms: []*pb.Room{legacy}}); err != nil {
		t.Fatal(err)
	}
	renamed, err := owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: id}, headers))
	if err != nil || renamed.Msg.Room.Name != legacy.Name {
		t.Fatal(renamed, err)
	}
}
