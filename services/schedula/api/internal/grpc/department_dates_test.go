package grpc_test

import (
	"slices"
	"testing"

	"connectrpc.com/connect"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestDepartmentAssignmentSelectedDates(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{sharedTeaching: true})
	const first, middle, last = "2026-12-07", "2026-12-14", "2026-12-21"
	dates := []string{first, middle, last}
	placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{
			WorkloadId: item.Id, Revision: item.Revision, DepartmentId: item.DepartmentId, Date: first,
			Repeat: &rpc.WorkloadRepeat{DateTo: last, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY},
		},
		StartMinute: 510, SelectedDates: dates, RequestId: "12345678-1000-4000-8000-000000000001",
	}, as("scheduler")))
	if err != nil || len(placed.Msg.EventIds) != len(dates) {
		t.Fatalf("place series: %v, %v", placed, err)
	}
	lessonID := placed.Msg.EventId
	board := func(selected ...string) *rpc.DepartmentBoardFetchRequest {
		return &rpc.DepartmentBoardFetchRequest{
			DepartmentId: item.DepartmentId, TermId: item.TermId, LessonId: lessonID, MinBreak: 10, SelectedDates: selected,
		}
	}
	fetch := func(selected ...string) *rpc.DepartmentLesson {
		t.Helper()
		result, err := client.DepartmentBoardFetch(ctx, signed(board(selected...), as("head")))
		if err != nil || len(result.Msg.Lessons) != 1 {
			t.Fatalf("board for %v: %v, %v", selected, result, err)
		}
		if len(selected) == 0 {
			selected = dates
		}
		lesson := result.Msg.Lessons[0]
		if len(lesson.Events) != len(selected) {
			t.Fatalf("expected dates %v, got %v", selected, lesson.Events)
		}
		for i, event := range lesson.Events {
			if event.Details.Date != selected[i] || event.SeriesId == "" {
				t.Fatalf("expected date %s in series, got %v", selected[i], event)
			}
		}
		for _, interval := range result.Msg.Occupied {
			if !slices.Contains(selected, interval.Date) {
				t.Fatalf("occupancy outside %v: %v", selected, interval)
			}
		}
		return lesson
	}
	request := func(selected ...string) *rpc.DepartmentAssignRequest {
		t.Helper()
		q := &rpc.DepartmentAssignRequest{Board: board(selected...)}
		for _, event := range fetch(selected...).Events {
			q.Members = append(q.Members, &rpc.WorkloadRef{Id: event.Id, Revision: event.Revision})
		}
		return q
	}
	assign := func(q *rpc.DepartmentAssignRequest) *rpc.DepartmentAssignResponse {
		t.Helper()
		result, err := client.DepartmentAssign(ctx, signed(q, as("head")))
		if err != nil || result.Msg.Blocker != "" {
			t.Fatalf("assign %v: %v, %v", q, result, err)
		}
		return result.Msg
	}
	type state struct {
		revision      int32
		room, teacher string
	}
	check := func(want ...state) {
		t.Helper()
		for i, event := range fetch().Events {
			got := state{event.Revision, event.Details.RoomId, event.Details.InstructorId}
			if event.Id != placed.Msg.EventIds[i] || event.SeriesId != lessonID || got != want[i] {
				t.Fatalf("%s: want %+v in original series, got %v", dates[i], want[i], event)
			}
		}
	}

	all := fetch()
	lessonID = all.Events[0].SeriesId
	if !slices.ContainsFunc(all.Rooms, func(o *rpc.ResourceOption) bool { return o.Id == "b" && o.Blocker != "" }) {
		t.Fatalf("missing booking on %s: %v", last, all.Rooms)
	}
	free := fetch(first, middle)
	if !slices.ContainsFunc(free.Rooms, func(o *rpc.ResourceOption) bool {
		return o.Id == "b" && o.Blocker == "" && len(o.Gaps) == 2 && o.Gaps[0].Date == first && o.Gaps[1].Date == middle
	}) {
		t.Fatalf("booking on the excluded date blocked the room: %v", free.Rooms)
	}
	q := request(first, middle)
	q.Resource = &rpc.DepartmentAssignRequest_Rooms{Rooms: &rpc.ResourceSelection{Ids: []string{"a", "b"}}}
	q.Preview = true
	preview := assign(q)
	if len(preview.Allocations) != 2 || preview.Allocations[0].Date != first || preview.Allocations[1].Date != middle || preview.Confirmation == "" {
		t.Fatalf("preview of two rooms for two dates: %v", preview)
	}
	empty := state{1, "", ""}
	check(empty, empty, empty)
	q.Preview = false
	q.Resource = &rpc.DepartmentAssignRequest_RoomId{RoomId: "b"}
	if _, err := client.DepartmentAssign(ctx, signed(q, as("foreign-head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("foreign assignment: %v", err)
	}
	if _, err := client.DepartmentBoardFetch(ctx, signed(q.Board, as("foreign-head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("foreign board: %v", err)
	}
	for _, invalid := range [][]string{{first, first}, {first, "2026-12-32"}, {first, "2026-12-08"}} {
		q.Board = board(invalid...)
		if _, err := client.DepartmentBoardFetch(ctx, signed(q.Board, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("board accepted invalid dates %v: %v", invalid, err)
		}
		if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("assignment accepted invalid dates %v: %v", invalid, err)
		}
	}
	q.Board = board(first, middle)
	q.Board.LessonId = "unrelated-series"
	if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("assignment with unrelated lesson: %v", err)
	}
	for _, mismatch := range [][]string{nil, {first}, {first, last}} {
		q.Board = board(mismatch...)
		if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("members do not match dates %v: %v", mismatch, err)
		}
	}
	check(empty, empty, empty)
	q.Board = board(first, middle)
	assign(q)
	check(state{2, "b", ""}, state{2, "b", ""}, empty)

	stale := request(first, middle)
	stale.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	q = request(middle, last)
	q.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher-2"}
	assign(q)
	if _, err := client.DepartmentAssign(ctx, signed(stale, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted stale second member: %v", err)
	}
	check(state{2, "b", ""}, state{3, "b", "teacher-2"}, state{2, "", "teacher-2"})
	q = request(middle)
	q.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	assign(q)
	q = request(last)
	q.Resource = &rpc.DepartmentAssignRequest_Instructors{Instructors: &rpc.ResourceSelection{}}
	assign(q)
	q = request(first)
	q.Resource = &rpc.DepartmentAssignRequest_Rooms{Rooms: &rpc.ResourceSelection{}}
	assign(q)
	check(state{3, "", ""}, state{4, "b", "teacher"}, state{3, "", ""})

	if err := db.Exec("UPDATE events SET room_id = 'a', lecture_hall_assigned = true, revision = revision + 1 WHERE id = ?", placed.Msg.EventIds[2]).Error; err != nil {
		t.Fatal(err)
	}
	if locked := fetch(last); !locked.Events[0].LectureHallAssigned || len(locked.Rooms) != 0 {
		t.Fatalf("locked room editable: %v", locked)
	}
	q = request(middle, last)
	q.Resource = &rpc.DepartmentAssignRequest_RoomId{}
	if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("cleared a locked hall: %v", err)
	}
	if unlocked := fetch(middle); len(unlocked.Rooms) != 2 {
		t.Fatalf("hall on a different date hid room options: %v", unlocked)
	}
	q = request(middle)
	q.Resource = &rpc.DepartmentAssignRequest_RoomId{RoomId: "a"}
	assign(q)
	check(state{3, "", ""}, state{5, "a", "teacher"}, state{4, "a", ""})
}
