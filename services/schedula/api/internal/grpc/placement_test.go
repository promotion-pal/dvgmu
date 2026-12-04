package grpc_test

import (
	"fmt"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestWorkloadClassDuration(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	durations := []int32{45, 100, 145, 185, 255}
	row := &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: "2026-12-15", DateTo: "2026-12-15", PlannedHours: 10,
	}
	for index, duration := range durations {
		row.HoursPerClass = int32(index + 1)
		saved, err := client.saveWorkload(ctx, row)
		if err != nil || saved.Msg.Item.DurationMinutes != duration {
			t.Fatalf("%d hours: %v, %v", index+1, saved, err)
		}
		row = saved.Msg.Item
		day := &rpc.WorkloadDay{WorkloadId: row.Id, Revision: row.Revision, Date: row.DateFrom}
		grid, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{Day: day}, client.as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		var starts []int32
		for _, cell := range grid.Msg.Cells {
			if cell.RoomId == "a214" {
				starts = append(starts, cell.StartMinute)
			}
		}
		var want []int32
		for start := int32(510); start+duration <= 1140; start += 60 {
			want = append(want, start)
		}
		if !slices.Equal(starts, want) {
			t.Fatalf("%d hours: room starts %v, want %v", row.HoursPerClass, starts, want)
		}
		placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day: day, RoomId: "a214", StartMinute: 510, RequestId: fmt.Sprintf("553cecac-2186-448c-9200-%012d", index),
		}, client.as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		for _, offset := range []int32{duration - 1, duration} {
			next, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{
				Day: day, RoomId: "a214", StartMinute: 510 + offset,
			}, client.as("scheduler")))
			if err != nil || len(next.Msg.Dates) != 1 || (len(next.Msg.Dates[0].Blockers) > 0) != (offset < duration) {
				t.Fatalf("%d academic hours at offset %d: %v, %v", row.HoursPerClass, offset, next, err)
			}
		}
		if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{
			EventId: placed.Msg.EventId, Revision: 1,
		}, client.as("scheduler"))); err != nil {
			t.Fatal(err)
		}
	}
	row.HoursPerClass = 6
	if _, err := client.saveWorkload(ctx, row); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accepted six-hour norm: %v", err)
	}
}

func TestSingleWorkloadPlacement(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	work, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: "2026-12-21", DateTo: "2026-12-25",
		DurationMinutes: 90, PlannedHours: 100, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	item := work.Msg.Item
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: "2026-12-21"}
	gridReq := &rpc.WorkloadGridFetchRequest{Day: day}
	place := &rpc.WorkloadPlaceRequest{
		Day: day, RoomId: "a214", StartMinute: 510, RequestId: "b35ee517-ea8a-4cfb-8821-356d219ec49a",
	}
	for _, user := range []string{"teacher", "student"} {
		if _, err := client.WorkloadGridFetch(ctx, signed(gridReq, client.as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s grid access: %v", user, err)
		}
		if _, err := client.WorkloadPlace(ctx, signed(place, client.as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s placement access: %v", user, err)
		}
	}
	cell := func() *rpc.WorkloadCell {
		t.Helper()
		res, err := client.WorkloadGridFetch(ctx, signed(gridReq, client.as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range res.Msg.Cells {
			if c.RoomId == place.RoomId && c.StartMinute == place.StartMinute {
				return c
			}
		}
		t.Fatal("room and time missing from grid")
		return nil
	}
	if c := cell(); len(c.Blockers) != 0 {
		t.Fatalf("free slot blocked: %v", c)
	}
	put := func() (*connect.Response[rpc.WorkloadPlaceResponse], error) {
		return client.WorkloadPlace(ctx, signed(place, client.as("scheduler")))
	}
	created, err := put()
	if err != nil || created.Msg.EventId == "" {
		t.Fatalf("place workload: %v, %v", created, err)
	}
	id := created.Msg.EventId
	if replay, err := put(); err != nil || replay.Msg.EventId != id {
		t.Fatalf("repeat confirmation: %v, %v", replay, err)
	}
	t.Run("placement with unavailable student counts", func(t *testing.T) {
		client.studentFacetsUnavailable.Store(true)
		t.Cleanup(func() { client.studentFacetsUnavailable.Store(false) })
		if replay, err := put(); err != nil || replay.Msg.EventId != id {
			t.Fatalf("repeat confirmation during MDM outage: %v, %v", replay, err)
		}
		if _, err := client.WorkloadGridFetch(ctx, signed(gridReq, client.as("scheduler"))); connect.CodeOf(err) != connect.CodeUnavailable {
			t.Fatalf("automatic attendance during MDM outage: %v", err)
		}
		manual := proto.CloneOf(gridReq)
		manual.Day.ExpectedAttendance = 20
		grid, err := client.WorkloadGridFetch(ctx, signed(manual, client.as("scheduler")))
		if err != nil || grid.Msg.ExpectedAttendance != 20 {
			t.Fatalf("manual attendance during MDM outage: %v, %v", grid, err)
		}
	})
	place.StartMinute = 570 // The second academic start overlaps the first lesson.
	blocked := cell()
	for _, reason := range []string{"Площадка уже занята", "Группа или подгруппа уже занята"} {
		if !slices.Contains(blocked.Blockers, reason+" — Внутренние болезни · группа 301 · 08:30–10:10") {
			t.Fatalf("occupied slot missing conflict details: %v", blocked)
		}
	}
	place.StartMinute = 510
	place.RequestId = "697c3889-3894-46af-a02d-a2d7df31c73a"
	if _, err := put(); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("concurrent choice of occupied cell: %v", err)
	}
	balance := func(drafts, published int32) {
		t.Helper()
		res, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, client.as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		for _, row := range res.Msg.Items {
			if row.Id == item.Id && row.DraftHours == drafts && row.PublishedHours == published &&
				row.PlannedHours-row.DraftHours-row.PublishedHours == item.PlannedHours-drafts-published {
				return
			}
		}
		t.Fatalf("incorrect workload balance: %v", res.Msg.Items)
	}
	balance(2, 0)
	changedGroup := proto.CloneOf(item)
	changedGroup.Audiences[0].Group = "402"
	if _, err := client.saveWorkload(ctx, changedGroup); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("changed group with placed draft: %v", err)
	}
	balance(2, 0)
	f := &rpc.ScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: day.Date}, IncludeDrafts: true}
	for _, user := range []string{"student", "teacher", "scheduler"} {
		view, err := client.ScheduleFetch(ctx, signed(f, client.as(user)))
		if err != nil {
			t.Fatal(err)
		}
		found := slices.ContainsFunc(view.Msg.Events, func(e *pb.Event) bool { return e.Id == id })
		if found != (user == "scheduler") {
			t.Fatalf("draft visibility for %s: %v", user, view.Msg.Events)
		}
	}
	unassigned, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: 1}, client.as("admin")))
	if err != nil || len(unassigned.Msg.Events) != 0 || !slices.ContainsFunc(unassigned.Msg.Issues, func(issue *pb.Issue) bool {
		return issue.Message == "Не назначен преподаватель или наставник"
	}) {
		t.Fatalf("publication without an event instructor: %v, %v", unassigned, err)
	}
	revision := assignPlacedInstructor(t, client, client.as("scheduler"), id, day.Date)
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: revision}, client.as("admin")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish placement: %v, %v", pub, err)
	}
	balance(0, 2)
	changedType := proto.CloneOf(item)
	changedType.Type = scheduleenum.EventType_EVENT_TYPE_LAB
	if _, err := client.saveWorkload(ctx, changedType); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("changed type with published hours: %v", err)
	}
	balance(0, 2)
	for _, user := range []string{"student", "teacher"} {
		view, err := client.ScheduleFetch(ctx, signed(f, client.as(user)))
		if err != nil || !slices.ContainsFunc(view.Msg.Events, func(e *pb.Event) bool { return e.Id == id }) {
			t.Fatalf("published placement missing for %s: %v, %v", user, view, err)
		}
	}

	// Two schedulers confirm the last pair at different times from the same preview.
	item.PlannedHours = 4
	saved, err := client.saveWorkload(ctx, item)
	if err != nil {
		t.Fatal(err)
	}
	day.Revision = saved.Msg.Item.Revision
	race := func(starts [2]int32, keys [2]string) {
		t.Helper()
		results := make(chan error, 2)
		for i, user := range []string{"scheduler", "scheduler-2"} {
			go func() {
				_, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
					Day: day, RoomId: "a214", StartMinute: starts[i], RequestId: keys[i],
				}, client.as(user)))
				results <- err
			}()
		}
		var success, rejected int
		for range 2 {
			err := <-results
			switch {
			case err == nil:
				success++
			case connect.CodeOf(err) == connect.CodeFailedPrecondition:
				rejected++
			default:
				t.Fatalf("unexpected concurrent confirmation error: %v", err)
			}
		}
		if success != 1 || rejected != 1 {
			t.Fatalf("concurrent placements: %d saved, %d rejected", success, rejected)
		}
	}
	race([2]int32{720, 840}, [2]string{"3518c0ae-2165-44de-9851-14414eb45aa6", "d7baf222-7161-45f6-b87d-7fddaea720bc"})
	grid, err := client.WorkloadGridFetch(ctx, signed(gridReq, client.as("scheduler")))
	if err != nil || len(grid.Msg.Drafts) != 1 || grid.Msg.Drafts[0].Details.Date != day.Date {
		t.Fatalf("expected the remaining editable draft in the grid: %v, %v", grid, err)
	}
	draft := grid.Msg.Drafts[0]
	draft.Details.DurationMinutes--
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{
		Id: draft.Id, Revision: draft.Revision, Details: draft.Details,
	}, client.as("scheduler"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("changed duration of a placed class outside the register: %v", err)
	}
	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Holidays: []*pb.Holiday{{Date: day.Date, Name: "Новый выходной"}},
	}}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	publication, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision}, client.as("publisher")))
	if err != nil || len(publication.Msg.Events) != 0 || !slices.ContainsFunc(publication.Msg.Issues, func(issue *pb.Issue) bool {
		return issue.Type == scheduleenum.IssueType_ISSUE_TYPE_HOLIDAY
	}) {
		t.Fatalf("holiday added after placement: %v, %v", publication, err)
	}
	balance(2, 2)

	item.PlannedHours, item.Revision = 10, day.Revision
	saved, err = client.saveWorkload(ctx, item)
	if err != nil {
		t.Fatal(err)
	}
	day.Revision, day.Date = saved.Msg.Item.Revision, "2026-12-22"
	race([2]int32{540, 540}, [2]string{"3eec879a-cb2d-4618-a9a4-6682de1fb1b1", "56b28577-ca5f-465e-968c-34a8eb04d541"})
	balance(4, 2)
}
