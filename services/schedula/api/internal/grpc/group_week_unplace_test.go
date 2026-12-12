package grpc_test

import (
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/storage"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestGroupWeekUnplaceMixedSeries(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	office, admin := as("scheduler"), as("admin")
	const start = 510
	day := func(from string, recurrence enums.Recurrence) *rpc.WorkloadDay {
		return &rpc.WorkloadDay{
			WorkloadId: item.Id, Revision: item.Revision, DepartmentId: item.DepartmentId, Date: from,
			Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: recurrence},
		}
	}
	place := func(recurrence enums.Recurrence, requestID string, dates ...string) []string {
		t.Helper()
		res, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day: day(item.DateFrom, recurrence), StartMinute: start, RequestId: requestID, SelectedDates: dates,
		}, office))
		if err != nil || len(res.Msg.EventIds) != len(dates) {
			t.Fatalf("place on %v: %v, %v", dates, res, err)
		}
		return res.Msg.EventIds
	}
	const publishedDate, draftDate = "2026-12-07", "2026-12-21"
	even := place(enums.Recurrence_RECURRENCE_EVEN, "12345678-1000-4000-8000-000000000001", publishedDate, draftDate)
	odd := place(enums.Recurrence_RECURRENCE_ODD, "12345678-1000-4000-8000-000000000002", item.DateFrom, "2026-12-14")
	assign := &rpc.DepartmentAssignRequest{
		Board:    &rpc.DepartmentBoardFetchRequest{DepartmentId: item.DepartmentId, TermId: item.TermId, MinBreak: 10},
		Members:  []*rpc.WorkloadRef{{Id: even[0], Revision: 1}, {Id: even[1], Revision: 1}},
		Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "a"},
	}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	for _, ref := range assign.Members {
		ref.Revision++
	}
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	publication, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{
		Id: even[0], Revision: 3,
	}, as("publisher")))
	if err != nil || len(publication.Msg.Events) != 1 || publication.Msg.Events[0].Details.Date != publishedDate {
		t.Fatalf("publish one date: %v, %v", publication, err)
	}
	if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: odd[0], Revision: 1}, office)); err != nil {
		t.Fatal(err)
	}
	if _, err := client.GroupWeekUnplace(ctx, signed(&rpc.GroupWeekUnplaceRequest{EventId: odd[0], Revision: 1}, office)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a stale grid card removed the remaining date after a calendar action: %v", err)
	}
	grid := func(from string, recurrence enums.Recurrence) *rpc.GroupDay {
		t.Helper()
		res, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{
			Day: day(from, recurrence), Group: "301", AllowPartial: true,
		}, office))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Days[0]
	}
	assertBalance := func(drafts, published int32) {
		t.Helper()
		res, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId}, office))
		if err != nil || len(res.Msg.Items) != 1 || res.Msg.Items[0].DraftHours != drafts || res.Msg.Items[0].PublishedHours != published {
			t.Fatalf("want %d draft and %d published hours: %v, %v", drafts, published, res, err)
		}
	}
	assertResourceOccupancy := func(want int) {
		t.Helper()
		dates := []time.Time{time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC), time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC)}
		events, err := storage.New(db).PlannerEvents(ctx, dates, nil, []string{"teacher"}, []string{"a"})
		if err != nil || len(events) != want {
			t.Fatalf("want %d events occupying the assigned resources: %v, %v", want, events, err)
		}
	}
	visible := grid(draftDate, enums.Recurrence_RECURRENCE_EVEN)
	if !slices.Equal(visible.Dates, []string{draftDate}) || len(visible.Events) != 1 || visible.Events[0].Id != even[1] {
		t.Fatalf("only the last draft should be visible under the date filter: %v", visible)
	}
	remove := &rpc.GroupWeekUnplaceRequest{EventId: even[1], Revision: visible.Events[0].Revision}
	if _, err := client.GroupWeekUnplace(ctx, signed(remove, office)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("removed a series containing a publication without permission: %v", err)
	}
	confirm, err := client.GroupWeekUnplace(ctx, signed(remove, admin))
	if err != nil || !confirm.Msg.RequiresCancellationReason {
		t.Fatalf("missing confirmation for the hidden published date: %v, %v", confirm, err)
	}
	assertBalance(4, 2)
	assertResourceOccupancy(2)
	remove.Reason = "Серия снята с сетки"
	for range 2 {
		res, err := client.GroupWeekUnplace(ctx, signed(remove, admin))
		if err != nil || res.Msg.RequiresCancellationReason {
			t.Fatalf("remove series or retry: %v, %v", res, err)
		}
	}
	assertBalance(2, 0)
	assertResourceOccupancy(0)
	if day := grid(item.DateFrom, enums.Recurrence_RECURRENCE_EVEN); len(day.Events) != 0 || !slices.ContainsFunc(day.Slots, func(slot *rpc.GroupSlot) bool {
		return slot.Start == start && slot.Blocker == "" && slot.AvailableCount == 2
	}) {
		t.Fatalf("the slot should be free on both dates: %v", day)
	}
	if day := grid(item.DateFrom, enums.Recurrence_RECURRENCE_ODD); len(day.Events) != 1 || day.Events[0].Id != odd[1] {
		t.Fatalf("the other series should retain the date left by the calendar action: %v", day)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: even[0]}, admin))
	if err != nil || len(history.Msg.Changes) != 1 {
		t.Fatalf("expected one cancellation in the history: %v, %v", history, err)
	}
	change := history.Msg.Changes[0]
	if change.Type != enums.ChangeType_CHANGE_TYPE_CANCEL || change.Reason != remove.Reason || change.AuthorId != "admin" ||
		change.Before.GetStatus() != enums.EventStatus_EVENT_STATUS_PUBLISHED || change.After.GetStatus() != enums.EventStatus_EVENT_STATUS_CANCELLED {
		t.Fatalf("cancellation history: %v", change)
	}
}
