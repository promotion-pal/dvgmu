package grpc_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestSharedTeachingResources(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixtureWithDirectory(t, testDirectory{sharedTeaching: true})
	rooms := []*pb.Room{{Id: "c", Name: "Малая 1", Capacity: 15, Site: &pb.Site{Id: "site"}, ClosesAt: 1335}, {Id: "d", Name: "Малая 2", Capacity: 20, Site: &pb.Site{Id: "site"}, ClosesAt: 1335}}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: rooms}}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	for _, r := range rooms {
		if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: r.Id}, Assigned: true}, as("scheduler"))); err != nil {
			t.Fatal(err)
		}
	}
	board := &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10}
	place := func(group string, size int32, n int) string {
		t.Helper()
		w := item
		if group != "301" {
			res, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{TermId: "term", SubjectId: item.SubjectId, DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_CLASS, Audiences: []*pb.Audience{{Group: group, Course: 4}}, PlannedHours: 4, HoursPerClass: 2, DateFrom: item.DateFrom, DateTo: item.DateTo}}, as("scheduler")))
			if err != nil {
				t.Fatal(err)
			}
			w = res.Msg.Item
		}
		res, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{Day: &rpc.WorkloadDay{WorkloadId: w.Id, Revision: w.Revision, Date: w.DateFrom, DepartmentId: plannerDepartment, ExpectedAttendance: size, Repeat: &rpc.WorkloadRepeat{DateTo: w.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_EVEN}}, SelectedDates: []string{"2026-12-07", "2026-12-21"}, StartMinute: 750, RequestId: fmt.Sprintf("12345678-1000-4000-8000-%012d", n)}, as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.EventIds[0]
	}
	first := place("301", 26, 1)
	second := place("402", 9, 2)
	third := place("503", 1, 3)
	fetch := func(id string) *rpc.DepartmentLesson {
		t.Helper()
		r, err := client.DepartmentBoardFetch(ctx, signed(board, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		for _, l := range r.Msg.Lessons {
			if l.Events[0].Id == id {
				return l
			}
		}
		t.Fatalf("missing lesson %s", id)
		return nil
	}
	selection := func(id string, room bool, ids ...string) *rpc.DepartmentAssignRequest {
		t.Helper()
		q := &rpc.DepartmentAssignRequest{Board: board, Preview: true, VisibleWeeks: enums.Recurrence_RECURRENCE_WEEKLY}
		for _, e := range fetch(id).Events {
			q.Members = append(q.Members, &rpc.WorkloadRef{Id: e.Id, Revision: e.Revision})
		}
		set := &rpc.ResourceSelection{Ids: ids}
		if room {
			q.Resource = &rpc.DepartmentAssignRequest_Rooms{Rooms: set}
		} else {
			q.Resource = &rpc.DepartmentAssignRequest_Instructors{Instructors: set}
		}
		return q
	}
	preview := func(q *rpc.DepartmentAssignRequest) *rpc.DepartmentAssignResponse {
		t.Helper()
		r, err := client.DepartmentAssign(ctx, signed(q, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg
	}
	confirm := func(q *rpc.DepartmentAssignRequest) *rpc.DepartmentAssignResponse {
		t.Helper()
		res := preview(q)
		if res.Blocker != "" || len(res.Warnings) == 0 || res.Confirmation == "" {
			t.Fatalf("missing warning: %v", res)
		}
		q.Preview = false
		if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("unchecked joint assignment: %v", err)
		}
		q.Confirmation = res.Confirmation
		if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); err != nil {
			t.Fatal(err)
		}
		return res
	}
	if out := preview(selection(first, true, "c")); out.Blocker == "" {
		t.Fatal("one small room accepted")
	}
	pair := selection(first, true, "c", "d")
	pair.VisibleDate = "2026-12-07"
	pair.Members = pair.Members[:1]
	if _, err := client.DepartmentAssign(ctx, signed(pair, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted one member of a series: %v", err)
	}
	pair = selection(first, true, "c", "d")
	pair.VisibleDate = "2026-12-07"
	out := preview(pair)
	if len(out.Allocations) != 2 || out.Allocations[0].Date != "2026-12-07" || out.Allocations[1].Date != "2026-12-21" {
		t.Fatalf("allocation preview should cover both dates: %v", out)
	}
	confirm(pair)
	assignInstructor := func(id string) {
		t.Helper()
		q := selection(first, false, id)
		q.VisibleDate = "2026-12-21"
		q.Preview = false
		if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); err != nil {
			t.Fatal(err)
		}
		for _, e := range fetch(first).Events {
			if len(e.AssignedInstructors) != 1 || e.AssignedInstructors[0].Id != id || e.Details.InstructorId != id {
				t.Fatalf("expected one instructor %q: %v", id, e)
			}
		}
	}
	assignInstructor("teacher-2")
	assignInstructor("teacher")
	multiple := selection(first, false, "teacher", "teacher-2")
	for _, previewOnly := range []bool{true, false} {
		multiple.Preview = previewOnly
		if _, err := client.DepartmentAssign(ctx, signed(multiple, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("multiple instructors, preview=%t: %v", previewOnly, err)
		}
	}
	split := fetch(first)
	if !slices.Contains(split.Warnings, "Группа распределена по нескольким аудиториям") {
		t.Fatalf("missing board warnings: %v", split.Warnings)
	}
	for i, e := range split.Events {
		if len(e.RoomAllocations) != 2 || e.RoomAllocations[0].Seats != 15 || e.RoomAllocations[1].Seats != 11 ||
			len(e.AssignedInstructors) != 1 || e.AssignedInstructors[0].Id != "teacher" || e.Revision != multiple.Members[i].Revision {
			t.Fatalf("incomplete allocation: %v", e)
		}
	}
	secondLesson := fetch(second)
	if !slices.ContainsFunc(secondLesson.Rooms, func(o *rpc.ResourceOption) bool {
		return o.Id == "d" && o.Warning == "Совмещение в 2 из 2 дат" && o.Blocker == ""
	}) || !slices.ContainsFunc(secondLesson.Instructors, func(o *rpc.ResourceOption) bool {
		return o.Id == "teacher" && strings.HasPrefix(o.Warning, "Одновременно занят на другой паре в 2 из 2 дат\n") &&
			strings.Contains(o.Warning, "07.12 · 12:30–14:10 · Терапия · 301 · Корпус · Малая 1, Корпус · Малая 2") && o.Blocker == ""
	}) {
		t.Fatalf("expected selectable shared options on the board: %v", secondLesson)
	}
	out = confirm(selection(second, true, "d"))
	if !slices.Equal(out.Warnings, []string{"07.12 · Корпус · Малая 2 · 20 / 20 мест", "21.12 · Корпус · Малая 2 · 20 / 20 мест"}) {
		t.Fatalf("expected total room occupancy for both dates: %v", out.Warnings)
	}
	confirm(selection(second, false, "teacher"))
	thirdLesson := fetch(third)
	if !slices.ContainsFunc(thirdLesson.Rooms, func(o *rpc.ResourceOption) bool {
		return o.Id == "d" && strings.Contains(o.Blocker, "Недоступна · Корпус · Малая 2 · одновременно идут две пары")
	}) {
		t.Fatalf("expected full room to be shown as busy: %v", thirdLesson.Rooms)
	}
	if !slices.ContainsFunc(thirdLesson.Instructors, func(o *rpc.ResourceOption) bool {
		return o.Id == "teacher" && o.Warning == "Недоступен в 2 из 2 дат" && strings.Contains(o.Blocker, "12:30–14:10 · Терапия · 402 · Корпус · Малая 2")
	}) {
		t.Fatalf("expected an unavailable teacher with the other lesson details: %v", thirdLesson.Instructors)
	}
	blockedTeacher := selection(third, false, "teacher")
	if out := preview(blockedTeacher); !strings.Contains(out.Blocker, "более двух пар одновременно") {
		t.Fatalf("preview accepted a third simultaneous class: %v", out)
	}
	blockedTeacher.Preview = false
	if _, err := client.DepartmentAssign(ctx, signed(blockedTeacher, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a third simultaneous class was assigned: %v", err)
	}
	if out := preview(selection(third, true, "d")); out.Blocker == "" {
		t.Fatal("combined attendance over capacity")
	}
	q := selection(second, false, "foreign")
	if _, err := client.DepartmentAssign(ctx, signed(q, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("foreign instructor: %v", err)
	}
	removed := selection(second, false)
	removed.Preview = false
	if _, err := client.DepartmentAssign(ctx, signed(removed, as("head"))); err != nil {
		t.Fatal(err)
	}
	if slices.ContainsFunc(fetch(first).Warnings, func(w string) bool {
		return strings.HasPrefix(w, "Преподаватель ведёт несколько пар одновременно")
	}) {
		t.Fatal("stale overlap after unassignment")
	}
	confirm(selection(second, false, "teacher"))
	var firstRevision int32
	for _, id := range []string{first, second} {
		l := fetch(id)
		r, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: l.Events[0].Revision, Series: true}, as("publisher")))
		if err != nil || len(r.Msg.Events) != 2 {
			t.Fatalf("publish shared series: %v %v", r, err)
		}
		if id == first {
			firstRevision = r.Msg.Events[0].Revision
		}

	}
	period := &pb.ScheduleFilter{DateFrom: item.DateFrom, DateTo: item.DateTo}
	for teacher, total := range map[string]int{"teacher": 4, "teacher-2": 0} {
		r, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: period, Personal: true}, as(teacher)))
		if err != nil || len(r.Msg.Events) != total {
			t.Fatalf("personal calendar %s: %v %v", teacher, r, err)
		}
	}
	period.RoomId = "d"
	pub, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: period}, as("student")))
	if err != nil || len(pub.Msg.Events) != 4 {
		t.Fatalf("secondary room filter: %v %v", pub, err)
	}
	p, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(p.Msg.Items, func(w *rpc.WorkloadItem) bool { return w.Id == item.Id && w.PublishedHours == 4 }) {
		t.Fatal("workload charged more than once")
	}
	moved, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{EventId: first, Revision: firstRevision, Date: "2026-12-07", StartMinute: new(int32(750)), RoomId: "a", Reason: "Смена основной аудитории"}, as("publisher")))
	if err != nil || moved.Msg.Event == nil {
		t.Fatalf("move shared class: %v %v", moved, err)
	}
	e := moved.Msg.Event
	if len(e.AssignedInstructors) != 1 || e.AssignedInstructors[0].Id != "teacher" || len(e.RoomAllocations) != 2 || e.Details.RoomId != "a" || !slices.ContainsFunc(e.RoomAllocations, func(r *pb.RoomAllocation) bool { return r.Room.Id == "d" && r.Seats == 11 }) {
		t.Fatalf("lost assignments: %v", e)
	}

}
