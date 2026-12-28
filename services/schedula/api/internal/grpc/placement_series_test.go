package grpc_test

import (
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"

	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestUnplaceDirectWorkloadSeries(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	work, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", InstructorId: "teacher", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: "2027-01-01", DateTo: "2027-01-31",
		PlannedHours: 8, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	scheduler := client.as("scheduler")
	dates := []string{"2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"}
	day := &rpc.WorkloadDay{WorkloadId: work.Msg.Item.Id, Revision: 1, Date: dates[0], Repeat: &rpc.WorkloadRepeat{
		DateTo: dates[3], Weekday: 1, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY,
	}}
	place := func(requestID string, selected []string) []string {
		t.Helper()
		res, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day: day, RoomId: "a214", StartMinute: 540, RequestId: requestID, SelectedDates: selected,
		}, scheduler))
		if err != nil || len(res.Msg.EventIds) != len(selected) {
			t.Fatalf("place on %v: %v, %v", selected, res, err)
		}
		return res.Msg.EventIds
	}
	series := place("395b1034-92ea-40c9-b20c-c1f2a3956c96", dates[:3])
	other := place("87e49152-ce6a-4dba-ba30-bf1b4460f06e", dates[3:])[0]
	publication, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{
		Id: series[0], Revision: 1,
	}, client.as("publisher")))
	if err != nil || len(publication.Msg.Events) != 1 {
		t.Fatalf("publish one date: %v, %v", publication, err)
	}
	remove := &rpc.WorkloadUnplaceRequest{EventId: series[1], Revision: 2, Series: true}
	if _, err := client.WorkloadUnplace(ctx, signed(remove, scheduler)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("unplace accepted a stale revision: %v", err)
	}
	remove.Revision = 1
	for range 2 {
		if _, err := client.WorkloadUnplace(ctx, signed(remove, scheduler)); err != nil {
			t.Fatal(err)
		}
	}
	calendar, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: dates[0], DateTo: dates[3]}, IncludeDrafts: true,
	}, scheduler))
	if err != nil || len(calendar.Msg.Events) != 2 || calendar.Msg.Events[0].Id != series[0] ||
		calendar.Msg.Events[0].Status != scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED || calendar.Msg.Events[1].Id != other {
		t.Fatalf("expected the published occurrence and the other series to remain: %v, %v", calendar, err)
	}
	workload, err := client.EventWorkloadFetch(ctx, signed(&rpc.EventWorkloadFetchRequest{EventId: series[0]}, scheduler))
	if err != nil || workload.Msg.Workload.GetRemainingHours() != 4 {
		t.Fatalf("unplacing two drafts should release four hours: %v, %v", workload, err)
	}
}

func TestPartialWorkloadSeries(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	work, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: "2027-01-01", DateTo: "2027-01-31",
		DurationMinutes: 90, PlannedHours: 8, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	day := &rpc.WorkloadDay{WorkloadId: work.Msg.Item.Id, Revision: 1, Date: "2027-01-01", Repeat: &rpc.WorkloadRepeat{
		DateTo: "2027-01-25", Weekday: 1, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY,
	}}
	grid := &rpc.WorkloadGridFetchRequest{Day: day, RoomId: "a214", StartMinute: 540}
	preview := func() []*rpc.WorkloadDate {
		t.Helper()
		res, err := client.WorkloadGridFetch(ctx, signed(grid, client.as("scheduler")))
		if err != nil || res.Msg.DateCount != 4 {
			t.Fatalf("preview: %v, %v", res, err)
		}
		return res.Msg.Dates
	}
	before := preview()
	var all []string
	for _, entry := range before {
		if len(entry.Blockers) > 0 {
			t.Fatalf("unexpected conflict: %v", entry)
		}
		all = append(all, entry.Date)
	}
	if !slices.Equal(all, []string{"2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"}) {
		t.Fatal(all)
	}
	// A booking is added after the preview, on the third of four Mondays.
	booking := &pb.Booking{Id: "series-conflict", RoomId: grid.RoomId, Date: all[2], StartMinute: 555, DurationMinutes: 30, Title: "Бронь"}
	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Bookings: []*pb.Booking{booking}}}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	req := &rpc.WorkloadPlaceRequest{Day: day, RoomId: grid.RoomId, StartMinute: grid.StartMinute,
		RequestId: "395b1034-92ea-40c9-b20c-c1f2a3956c96", SelectedDates: all}
	put := func() (*connect.Response[rpc.WorkloadPlaceResponse], error) {
		return client.WorkloadPlace(ctx, signed(req, client.as("scheduler")))
	}
	if _, err := put(); connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), all[2]) {
		t.Fatalf("stale preview should reject the entire selection with its conflicting date: %v", err)
	}
	var free []string
	for _, entry := range preview() {
		if entry.Date == all[2] && !slices.Contains(entry.Blockers, "На это время есть бронь — Бронь · 09:15–09:45") {
			t.Fatalf("booking missing from its series date: %v", entry)
		}
		if len(entry.Blockers) == 0 {
			free = append(free, entry.Date)
		}
	}
	if !slices.Equal(free, []string{all[0], all[1], all[3]}) {
		t.Fatalf("wrong available dates after rollback: %v", free)
	}
	for _, bad := range [][]string{nil, {free[0], free[0]}, {"2027-01-05"}} {
		req.SelectedDates = bad
		if _, err := put(); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("invalid selection accepted: %v, %v", bad, err)
		}
	}
	req.SelectedDates = free
	response, err := put()
	if err != nil || len(response.Msg.EventIds) != 3 {
		t.Fatalf("save three free dates: %v, %v", response, err)
	}
	req.SelectedDates = []string{free[2], free[0], free[1]}
	if replay, err := put(); err != nil || !slices.Equal(replay.Msg.EventIds, response.Msg.EventIds) {
		t.Fatalf("retry changed the created drafts: %v, %v", replay, err)
	}
	assertBalance := func(drafts, published int32) {
		t.Helper()
		res, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, client.as("scheduler")))
		if err != nil || !slices.ContainsFunc(res.Msg.Items, func(row *rpc.WorkloadItem) bool {
			return row.Id == day.WorkloadId && row.PlannedHours == work.Msg.Item.PlannedHours && row.DraftHours == drafts && row.PublishedHours == published
		}) {
			t.Fatalf("unexpected workload totals: %v, %v", res, err)
		}
	}
	assertBalance(6, 0)
	removedID := response.Msg.EventIds[1]
	unplace := func(id string, revision int32, user string) error {
		_, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: id, Revision: revision}, client.as(user)))
		return err
	}
	dateRange := &pb.ScheduleFilter{DateFrom: all[0], DateTo: all[3]}
	beforeRemoval, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: dateRange, IncludeDrafts: true}, client.as("scheduler")))
	if err != nil || !slices.Contains(beforeRemoval.Msg.WorkloadDraftIds, removedID) {
		t.Fatalf("placed draft missing from card actions: %v, %v", beforeRemoval, err)
	}
	for _, user := range []string{"student", "teacher"} {
		if err := unplace(removedID, 1, user); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s could unplace a draft: %v", user, err)
		}
		view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: dateRange, IncludeDrafts: true}, client.as(user)))
		if err != nil || len(view.Msg.WorkloadDraftIds) != 0 || len(view.Msg.Events) != 0 {
			t.Fatalf("%s received drafts: %v, %v", user, view, err)
		}
	}
	if err := unplace(removedID, 2, "scheduler"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("wrong revision: %v", err)
	}
	for range 2 {
		if err := unplace(removedID, 1, "scheduler"); err != nil {
			t.Fatal(err)
		}
		assertBalance(4, 0)
	}
	if replay, err := put(); err != nil || !slices.Equal(replay.Msg.EventIds, response.Msg.EventIds) {
		t.Fatalf("placement retry after removal: %v, %v", replay, err)
	}
	assertBalance(4, 0)
	for _, entry := range preview() {
		if (len(entry.Blockers) == 0) != (entry.Date == free[1]) {
			t.Fatalf("only the removed instance should free its slot: %v", entry)
		}
	}
	replacement, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day:    &rpc.WorkloadDay{WorkloadId: day.WorkloadId, Revision: day.Revision, Date: free[1]},
		RoomId: grid.RoomId, StartMinute: 720, RequestId: "87e49152-ce6a-4dba-ba30-bf1b4460f06e",
	}, client.as("scheduler")))
	if err != nil || replacement.Msg.EventId == removedID {
		t.Fatalf("new placement: %v, %v", replacement, err)
	}
	assertBalance(6, 0)
	req.RequestId = "d882db50-436d-45f3-8db7-e8eb35393230"
	req.StartMinute = 720
	if _, err := put(); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted a series beyond remaining hours: %v", err)
	}
	req.Day = &rpc.WorkloadDay{WorkloadId: day.WorkloadId, Revision: day.Revision, Date: all[2]}
	req.SelectedDates = nil
	fourth, err := put()
	if err != nil {
		t.Fatal(err)
	}
	assertBalance(8, 0)
	seriesRevision := assignPlacedInstructor(t, client, client.as("scheduler"), response.Msg.EventId, free[0])
	assignPlacedInstructor(t, client, client.as("scheduler"), response.Msg.EventIds[2], free[2])
	fourthRevision := assignPlacedInstructor(t, client, client.as("scheduler"), fourth.Msg.EventId, all[2])
	replacementRevision := assignPlacedInstructor(t, client, client.as("scheduler"), replacement.Msg.EventId, free[1])
	publishedRevisions := make(map[string]int32)
	for _, publication := range []*rpc.EventPublishRequest{
		{Id: response.Msg.EventId, Revision: seriesRevision, Series: true},
		{Id: fourth.Msg.EventId, Revision: fourthRevision},
		{Id: replacement.Msg.EventId, Revision: replacementRevision},
	} {
		res, err := client.EventPublish(ctx, signed(publication, client.as("admin")))
		if err != nil || len(res.Msg.Events) == 0 {
			t.Fatalf("publication: %v, %v", res, err)
		}
		for _, event := range res.Msg.Events {
			publishedRevisions[event.Id] = event.Revision
		}
	}
	assertBalance(0, 8)
	if err := unplace(replacement.Msg.EventId, replacementRevision+1, "scheduler"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("published lesson removal: %v", err)
	}
	// Move one published occurrence of the original series, with no approval request.
	move := &rpc.EventMoveRequest{EventId: response.Msg.EventIds[0], Revision: seriesRevision + 1, Date: free[2],
		StartMinute: new(int32(540)), RoomId: grid.RoomId, Reason: "Смена аудитории"}
	for _, user := range []string{"student", "teacher", "scheduler", "reviewer"} {
		if _, err := client.EventMove(ctx, signed(move, client.as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s could move a publication: %v", user, err)
		}
	}
	blocked, err := client.EventMove(ctx, signed(move, client.as("publisher")))
	if err != nil || blocked.Msg.Event != nil || len(blocked.Msg.Issues) == 0 {
		t.Fatalf("overlapping series instance: %v, %v", blocked, err)
	}
	for _, kind := range []scheduleenum.IssueType{scheduleenum.IssueType_ISSUE_TYPE_ROOM, scheduleenum.IssueType_ISSUE_TYPE_INSTRUCTOR, scheduleenum.IssueType_ISSUE_TYPE_GROUP} {
		if !slices.ContainsFunc(blocked.Msg.Issues, func(issue *pb.Issue) bool { return issue.Type == kind }) {
			t.Fatalf("missing move conflict %v: %v", kind, blocked.Msg.Issues)
		}
	}
	room := &pb.Room{Id: "move-room", Site: &pb.Site{Id: "main"}, Name: "Аудитория 215",
		Capacity: 40, OpensAt: 480, ClosesAt: 1140}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{room}}}, client.as("admin"))); err != nil {
		t.Fatal(err)
	}
	move.Date, move.RoomId, move.StartMinute = free[1], room.Id, new(int32(900))
	moved, err := client.EventMove(ctx, signed(move, client.as("publisher")))
	if err != nil || moved.Msg.Event.GetId() != move.EventId || moved.Msg.Event.Revision != move.Revision+1 ||
		moved.Msg.Event.SeriesId == "" || moved.Msg.Event.Details.DurationMinutes != 100 {
		t.Fatalf("move series occurrence: %v, %v", moved, err)
	}
	if _, err := client.EventMove(ctx, signed(move, client.as("publisher"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale move accepted: %v", err)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: move.EventId}, client.as("admin")))
	if err != nil || len(history.Msg.Changes) != 1 {
		t.Fatalf("move history: %v, %v", history, err)
	}
	change := history.Msg.Changes[0]
	if change.Before.Details.Date != free[0] || change.After.Details.Date != move.Date ||
		change.Status != scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED || change.AuthorId != "publisher" ||
		change.Reason != move.Reason || change.DecidedAt == "" {
		t.Fatal(change)
	}
	assertBalance(0, 8)
	for _, entry := range preview() {
		occupied := slices.ContainsFunc(entry.Blockers, func(reason string) bool { return strings.HasPrefix(reason, "Площадка уже занята") })
		if entry.Date == free[0] && occupied || entry.Date == free[2] && !occupied {
			t.Fatalf("wrong room availability after moving one occurrence: %v", entry)
		}
	}
	want := []string{response.Msg.EventIds[0], response.Msg.EventIds[2], fourth.Msg.EventId, replacement.Msg.EventId}
	slices.Sort(want)
	for _, user := range []string{"teacher", "student"} {
		view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: &pb.ScheduleFilter{
			DateFrom: all[0], DateTo: all[3],
		}}, client.as(user)))
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, event := range view.Msg.Events {
			if event.Id == move.EventId && (event.Details.Date != move.Date || event.Details.RoomId != room.Id ||
				event.Details.GetStartMinute() != move.GetStartMinute()) {
				t.Fatalf("%s has the wrong moved lesson: %v", user, event)
			}
			if event.Id == response.Msg.EventIds[2] && (event.Details.Date != free[2] || event.Revision != publishedRevisions[event.Id] ||
				event.Details.RoomId != grid.RoomId || event.Details.GetStartMinute() != 540) {
				t.Fatalf("sibling occurrence changed: %v", event)
			}
			got = append(got, event.Id)
		}
		slices.Sort(got)
		if !slices.Equal(want, got) {
			t.Fatalf("%s calendar: got %v, want %v", user, got, want)
		}
	}

	t.Run("cancel the moved occurrence and release its hours once", func(t *testing.T) {
		// The ledger keeps the original two hours even after the norm changes.
		work.Msg.Item.PlannedHours, work.Msg.Item.HoursPerClass = 84, 3
		updated, err := client.saveWorkload(ctx, work.Msg.Item)
		if err != nil {
			t.Fatal(err)
		}
		day.Revision = updated.Msg.Item.Revision
		source := &rpc.EventWorkloadFetchRequest{EventId: move.EventId}
		for _, user := range []string{"student", "teacher"} {
			if _, err := client.EventWorkloadFetch(ctx, signed(source, client.as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s could inspect the workload: %v", user, err)
			}
		}
		checkSource := func(info *rpc.EventWorkload, remaining int32) {
			t.Helper()
			if info.GetItem().GetId() != day.WorkloadId || info.GetPlacementHours() != 2 ||
				info.GetRemainingHours() != remaining || info.GetItem().GetHoursPerClass() != 3 {
				t.Fatalf("unexpected lesson workload for balance %d: %v", remaining, info)
			}
		}
		before, err := client.EventWorkloadFetch(ctx, signed(source, client.as("publisher")))
		if err != nil {
			t.Fatal(err)
		}
		checkSource(before.Msg.Workload, 76)
		request := &rpc.EventCancelRequest{EventId: move.EventId, Revision: moved.Msg.Event.Revision, Reason: "Практикум отменён"}
		cancel := func(user string) (*connect.Response[rpc.EventCancelResponse], error) {
			return client.EventCancel(ctx, signed(request, client.as(user)))
		}
		for _, user := range []string{"teacher", "student", "scheduler", "reviewer"} {
			if _, err := cancel(user); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s cancellation: %v", user, err)
			}
		}
		request.Revision--
		if _, err := cancel("publisher"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("accepted a pre-move revision: %v", err)
		}
		request.Revision++
		request.Reason = " "
		if _, err := cancel("publisher"); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("accepted an empty reason: %v", err)
		}
		assertBalance(0, 8)
		request.Reason = "Практикум отменён"
		for range 2 {
			result, err := cancel("publisher")
			if err != nil || result.Msg.Event.GetStatus() != scheduleenum.EventStatus_EVENT_STATUS_CANCELLED ||
				result.Msg.Event.Id != move.EventId || result.Msg.Event.Revision != request.Revision+1 {
				t.Fatalf("cancel or retry: %v, %v", result, err)
			}
			checkSource(result.Msg.Workload, 78)
			assertBalance(0, 6)
		}
		reopened, err := client.EventWorkloadFetch(ctx, signed(source, client.as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		checkSource(reopened.Msg.Workload, 78)
		request.Reason = "Другая причина"
		if _, err := cancel("publisher"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("conflicting cancellation reported as a successful retry: %v", err)
		}
		history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: move.EventId}, client.as("admin")))
		if err != nil || len(history.Msg.Changes) != 2 {
			t.Fatalf("expected one move and one cancellation: %v, %v", history, err)
		}
		action := history.Msg.Changes[1]
		if action.Type != scheduleenum.ChangeType_CHANGE_TYPE_CANCEL || action.Reason != "Практикум отменён" ||
			action.AuthorId != "publisher" || action.DecidedAt == "" || action.Before.Status != scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED ||
			action.After.Status != scheduleenum.EventStatus_EVENT_STATUS_CANCELLED {
			t.Fatal(action)
		}
		grid, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{
			Day:    &rpc.WorkloadDay{WorkloadId: day.WorkloadId, Revision: day.Revision, Date: move.Date},
			RoomId: move.RoomId, StartMinute: move.GetStartMinute(),
		}, client.as("scheduler")))
		if err != nil || len(grid.Msg.Dates) != 1 || len(grid.Msg.Dates[0].Blockers) != 0 {
			t.Fatalf("cancelled slot still blocked: %v, %v", grid, err)
		}
		for _, user := range []string{"teacher", "student"} {
			view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: dateRange}, client.as(user)))
			if err != nil {
				t.Fatal(err)
			}
			var ids []string
			for _, event := range view.Msg.Events {
				ids = append(ids, event.Id)
				if event.Id == move.EventId {
					if event.Status != scheduleenum.EventStatus_EVENT_STATUS_CANCELLED || event.Details.Date != move.Date ||
						event.Details.GetStartMinute() != move.GetStartMinute() || event.Details.RoomId != move.RoomId {
						t.Fatalf("%s lost the cancellation at the moved slot: %v", user, event)
					}
				} else if event.Status != scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED || event.Revision != publishedRevisions[event.Id] {
					t.Fatalf("cancellation changed another lesson: %v", event)
				}
			}
			slices.Sort(ids)
			if !slices.Equal(ids, want) {
				t.Fatalf("%s calendar after cancellation: %v", user, ids)
			}
		}
	})
}
