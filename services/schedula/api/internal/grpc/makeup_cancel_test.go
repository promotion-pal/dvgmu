package grpc_test

import (
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestCancelDepartmentMakeup(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	req := &rpc.DepartmentMakeupRequest{
		DepartmentId: plannerDepartment, TermId: item.TermId, InstructorId: "teacher", RoomId: "a",
		StartWeek: 2, Weekday: 1, Hours: 2, StartMinute: 620, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY,
	}
	preview := func() *rpc.DepartmentMakeupResponse {
		t.Helper()
		result, err := client.DepartmentMakeup(ctx, signed(req, as("head")))
		if err != nil || len(result.Msg.Days) != 3 {
			t.Fatalf("makeup preview: %v, %v", result, err)
		}
		return result.Msg
	}
	req.Confirmation = preview().Confirmation
	if _, err := client.DepartmentMakeup(ctx, signed(req, as("head"))); err != nil {
		t.Fatal(err)
	}
	req.Confirmation = ""
	board := func() []*pb.Event {
		t.Helper()
		result, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{
			DepartmentId: plannerDepartment, TermId: item.TermId, MinBreak: 10, MakeupsOnly: true,
		}, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg.Makeups
	}
	days := board()
	if len(days) != 3 || preview().Days[0].Blocker == "" {
		t.Fatalf("expected a series reserving teacher and room: %v", days)
	}
	first := days[0]
	cancel := &rpc.EventCancelRequest{EventId: first.Id, Revision: first.Revision, Reason: "Ошибка в дате"}
	for _, user := range []string{"foreign-head", "teacher", "student", "scheduler", "kafedra-reviewer"} {
		if _, err := client.EventCancel(ctx, signed(cancel, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("cancel by %s: %v", user, err)
		}
	}
	if _, err := client.EventCancel(ctx, signed(&rpc.EventCancelRequest{
		EventId: first.Id, Revision: first.Revision, Reason: " ",
	}, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("no reason: %v", err)
	}
	if _, err := client.EventCancel(ctx, signed(&rpc.EventCancelRequest{
		EventId: first.Id, Revision: first.Revision + 1, Reason: cancel.Reason,
	}, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("wrong revision: %v", err)
	}
	for range 2 {
		result, err := client.EventCancel(ctx, signed(cancel, as("head")))
		if err != nil || result.Msg.GetEvent().GetStatus() != enums.EventStatus_EVENT_STATUS_CANCELLED ||
			result.Msg.Event.Revision != first.Revision+1 || result.Msg.Workload != nil {
			t.Fatalf("cancel single makeup: %v, %v", result, err)
		}
	}
	if remaining := board(); len(remaining) != 2 || remaining[0].Id != days[1].Id || remaining[1].Id != days[2].Id {
		t.Fatalf("other dates changed: %v", remaining)
	}
	if available := preview(); available.Days[0].Blocker != "" || available.Days[1].Blocker == "" {
		t.Fatalf("availability after cancellation: %v", available)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: first.Id}, as("reviewer")))
	if err != nil || len(history.Msg.Changes) != 1 || history.Msg.Changes[0].AuthorId != "head" ||
		history.Msg.Changes[0].Reason != cancel.Reason || history.Msg.Changes[0].Type != enums.ChangeType_CHANGE_TYPE_CANCEL {
		t.Fatalf("cancellation history: %v, %v", history, err)
	}
	filter := &pb.ScheduleFilter{DateFrom: first.Details.Date}
	personal, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: filter}, as("teacher")))
	if err != nil || len(personal.Msg.Events) != 1 || personal.Msg.Events[0].Status != enums.EventStatus_EVENT_STATUS_CANCELLED {
		t.Fatalf("teacher calendar: %v, %v", personal, err)
	}
	public, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: filter}, as("")))
	if err != nil || len(public.Msg.Events)+len(public.Msg.Rooms)+len(public.Msg.Sites)+len(public.Msg.Subjects)+len(public.Msg.GetGroupOptions().GetGroups()) != 0 {
		t.Fatalf("public disclosure: %v, %v", public, err)
	}
	if _, err := client.CalendarEventFetch(ctx, signed(&rpc.CalendarEventFetchRequest{EventId: first.Id}, as("foreign-head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("foreign department card: %v", err)
	}
	change, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: days[1].Id, Revision: days[1].Revision, Type: enums.ChangeType_CHANGE_TYPE_MOVE,
		Date: "2026-12-15", StartMinute: new(int32(620)), RoomId: "a", Reason: "Перенос отработки",
	}, as("teacher")))
	if err != nil || change.Msg.Change == nil {
		t.Fatalf("makeup change: %v, %v", change, err)
	}
	if _, err := client.EventCancel(ctx, signed(&rpc.EventCancelRequest{
		EventId: days[1].Id, Revision: days[1].Revision, Reason: cancel.Reason,
	}, as("publisher"))); err != nil || len(board()) != 1 {
		t.Fatalf("publisher cancellation: %v", err)
	}
	queue, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{}, as("teacher")))
	if err != nil || len(queue.Msg.Changes) != 1 || queue.Msg.Changes[0].Id != change.Msg.Change.Id ||
		queue.Msg.Changes[0].Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED {
		t.Fatalf("makeup transfer after cancellation: %v, %v", queue, err)
	}
	lesson, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: item.TermId, SubjectId: item.SubjectId, Type: item.Type, Audiences: item.Audiences,
		Date: first.Details.Date, StartMinute: first.Details.StartMinute, DurationMinutes: 100, RoomId: "a", InstructorId: "teacher",
	}}, as("scheduler")))
	if err != nil || len(lesson.Msg.Events) != 1 {
		t.Fatalf("reuse released slot: %v, %v", lesson, err)
	}
	draft := lesson.Msg.Events[0]
	published, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision}, as("publisher")))
	if err != nil || len(published.Msg.Events) != 1 {
		t.Fatalf("publish in released slot: %v, %v", published, err)
	}
	if _, err := client.EventCancel(ctx, signed(&rpc.EventCancelRequest{
		EventId: draft.Id, Revision: published.Msg.Events[0].Revision, Reason: cancel.Reason,
	}, as("head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("head cancelled regular lesson: %v", err)
	}
}
