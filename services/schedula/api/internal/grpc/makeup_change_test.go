package grpc_test

import (
	"crypto/rand"
	"testing"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestMakeupTransferDecidedOnlyByOwningDepartment(t *testing.T) {
	ctx := t.Context()
	f := newWorkloadFixture(t)
	catalog := baseTestCatalog()
	catalog.Rooms = append(catalog.Rooms, &pb.Room{
		Id: "other-room", Site: &pb.Site{Id: "main"}, Name: "Другая аудитория",
		Capacity: 30, OpensAt: 480, ClosesAt: 1140,
	})
	if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, f.as("admin"))); err != nil {
		t.Fatal(err)
	}
	for _, link := range []*rpc.DepartmentRoom{
		{DepartmentId: plannerDepartment, RoomId: "a214"},
		{DepartmentId: int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY), RoomId: "other-room"},
	} {
		if _, err := f.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: link, Assigned: true}, f.as("scheduler"))); err != nil {
			t.Fatal(err)
		}
	}
	store := storage.New(f.db)
	event := models.Event{
		ID: rand.Text(), Revision: 1, Status: enums.EventStatus_EVENT_STATUS_PUBLISHED, Type: enums.EventType_EVENT_TYPE_MAKEUP,
		TermID: "term", DepartmentID: plannerDepartment, InstructorID: "teacher", Audiences: []models.Audience{}, AuthorID: "head",
		Date: new(time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)), StartMinute: new(int32(540)), DurationMinutes: 100,
		RoomID: new("a214"), SeriesID: new(rand.Text()), Recurrence: enums.Recurrence_RECURRENCE_WEEKLY,
	}
	if err := store.InsertEvents(ctx, []models.Event{event}); err != nil {
		t.Fatal(err)
	}
	source, err := f.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
		Date: event.Date.Format(time.DateOnly), EventsOnly: true,
	}, f.as("teacher")))
	if err != nil || len(source.Msg.Events) != 1 || source.Msg.Events[0].Id != event.ID || source.Msg.Events[0].Subject.Name != "Отработка" {
		t.Fatalf("makeup missing from teacher transfer form: %v, %v", source, err)
	}
	move := &rpc.ChangeCreateRequest{
		EventId: event.ID, Type: enums.ChangeType_CHANGE_TYPE_MOVE, Revision: 1, Date: "2026-12-08",
		StartMinute: new(int32(600)), RoomId: "other-room", Reason: "Перенос отработки",
	}
	options, err := f.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
		EventId: event.ID, Type: move.Type, Date: move.Date,
	}, f.as("teacher")))
	if err != nil || len(options.Msg.Slots) == 0 || len(options.Msg.Rooms) != 1 || options.Msg.Rooms[0].Id != "a214" {
		t.Fatalf("makeup options: %v, %v", options, err)
	}
	if _, err := f.ChangeCreate(ctx, signed(move, f.as("teacher"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("foreign room accepted: %v", err)
	}
	move.RoomId = "a214"
	for _, user := range []string{"teacher-2", "reviewer", "admin"} {
		if _, err := f.ChangeCreate(ctx, signed(move, f.as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("request by %s: %v", user, err)
		}
	}
	if _, err := f.EventMove(ctx, signed(&rpc.EventMoveRequest{
		EventId: event.ID, Revision: 1, Date: move.Date, StartMinute: move.StartMinute, RoomId: move.RoomId, Reason: move.Reason,
	}, f.as("publisher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("direct move without department approval: %v", err)
	}
	for _, approve := range []bool{false, true} {
		created, err := f.ChangeCreate(ctx, signed(move, f.as("teacher")))
		if err != nil || created.Msg.GetChange().GetStage() != enums.ChangeStage_CHANGE_STAGE_DEPARTMENT ||
			len(created.Msg.GetChange().GetReviewRoute()) != 1 {
			t.Fatalf("makeup review route: %v, %v", created, err)
		}
		change := created.Msg.Change
		decision := &rpc.ChangeDecideRequest{Id: change.Id, Approve: approve, ReviewStep: change.ReviewStep, Decision: "Решение кафедры"}
		for _, user := range []string{"other-kafedra", "deanery-reviewer", "reviewer", "kafedra-reviewer"} {
			queue, err := f.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{Status: new(enums.ChangeStatus_CHANGE_STATUS_PENDING)}, f.as(user)))
			if err != nil {
				t.Fatal(err)
			}
			if user == "kafedra-reviewer" {
				if len(queue.Msg.Changes) != 1 || queue.Msg.Changes[0].Id != change.Id || !queue.Msg.Changes[0].CanDecide {
					t.Fatalf("department queue: %v", queue)
				}
			} else if len(queue.Msg.Changes) != 0 {
				t.Fatalf("makeup exposed to %s: %v", user, queue)
			} else if _, err := f.ChangeDecide(ctx, signed(decision, f.as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("decision by %s: %v", user, err)
			}
		}
		wantStatus, wantDate := enums.ChangeStatus_CHANGE_STATUS_REJECTED, "2026-12-07"
		if approve {
			wantStatus, wantDate = enums.ChangeStatus_CHANGE_STATUS_APPROVED, move.Date
			room := &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: move.RoomId}
			if _, err := f.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: room}, f.as("scheduler"))); err != nil {
				t.Fatal(err)
			}
			if _, err := f.ChangeDecide(ctx, signed(decision, f.as("kafedra-reviewer"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("approved after room was unassigned: %v", err)
			}
			if _, err := f.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: room, Assigned: true}, f.as("scheduler"))); err != nil {
				t.Fatal(err)
			}
		}
		result, err := f.ChangeDecide(ctx, signed(decision, f.as("kafedra-reviewer")))
		if err != nil || result.Msg.GetChange().GetStatus() != wantStatus {
			t.Fatalf("department decision: %v, %v", result, err)
		}
		saved, err := store.Event(ctx, event.ID)
		if err != nil || !saved.IsMakeup() || saved.Date.Format(time.DateOnly) != wantDate || saved.DurationMinutes != event.DurationMinutes ||
			saved.SeriesID == nil || *saved.SeriesID != *event.SeriesID {
			t.Fatalf("saved makeup: %v, %v", saved, err)
		}
	}
}
