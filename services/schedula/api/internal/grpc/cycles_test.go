package grpc_test

import (
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestCyclePlacementAssignmentsAndTransfers(t *testing.T) {
	ctx := t.Context()
	client, as, ordinary := plannerFixtureWithDirectory(t, testDirectory{sharedTeaching: true})
	term := &rpc.CyclesFetchRequest{TermId: "term"}
	department := &rpc.CyclesFetchRequest{TermId: "term", DepartmentId: plannerDepartment}
	ref := func(id string, revision int32) *rpc.WorkloadRef { return &rpc.WorkloadRef{Id: id, Revision: revision} }
	fetch := func(req *rpc.CyclesFetchRequest, user string) *rpc.CyclesFetchResponse {
		t.Helper()
		response, err := client.CyclesFetch(ctx, signed(req, as(user)))
		if err != nil {
			t.Fatal(err)
		}
		return response.Msg
	}
	for user, req := range map[string]*rpc.CyclesFetchRequest{"head": term, "scheduler": department, "student": term, "foreign-head": department} {
		if _, err := client.CyclesFetch(ctx, signed(req, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s accessed the other role's cycles: %v", user, err)
		}
	}
	createLoad := func(group string, course, hours int32) *rpc.WorkloadItem {
		t.Helper()
		r, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
			TermId: ordinary.TermId, SubjectId: ordinary.SubjectId, DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_CYCLE,
			Audiences: []*pb.Audience{{Group: group, Course: course}}, PlannedHours: hours, HoursPerClass: 4,
		}}, as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg.Item
	}
	first, second := createLoad("301", 3, 18), createLoad("402", 4, 8)
	loads := []*rpc.WorkloadRef{ref(first.Id, first.Revision), ref(second.Id, second.Revision)}
	if _, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{
		Day: &rpc.WorkloadDay{WorkloadId: first.Id, Revision: first.Revision, Date: "2026-12-07", DepartmentId: plannerDepartment},
	}, as("scheduler"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("cycle load was accepted by the ordinary planner: %v", err)
	}
	ordinaryStart := int32(1140)
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: ordinary.SubjectId, Type: enums.EventType_EVENT_TYPE_CLASS,
		Audiences: ordinary.Audiences, Date: "2026-12-10", StartMinute: &ordinaryStart, DurationMinutes: 45,
	}}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	occupancy := fetch(&rpc.CyclesFetchRequest{TermId: "term", WorkloadIds: []string{first.Id, second.Id}}, "scheduler")
	if len(occupancy.BusyDays) != 1 || occupancy.BusyDays[0].Date != "2026-12-10" ||
		occupancy.BusyDays[0].Group != "301" || occupancy.BusyDays[0].Title != "Пары" {
		t.Fatalf("whole-day occupancy: %v", occupancy.BusyDays)
	}
	blocked := &rpc.CyclePlanRequest{TermId: "term", Workload: loads[:1], Schedule: &rpc.CycleSchedule{Date: "2026-12-07", StartMinute: 540, HoursPerDay: 4}}
	if _, err := client.CyclePlan(ctx, signed(blocked, as("scheduler"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ordinary evening workload did not occupy the whole day: %v", err)
	}
	if len(fetch(term, "scheduler").Cycles) != 0 {
		t.Fatal("a rejected placement persisted")
	}
	if _, err := client.CyclePlan(ctx, signed(blocked, as("head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("department changed office dates: %v", err)
	}
	plan := &rpc.CyclePlanRequest{TermId: "term", Workload: loads[:1], Schedule: &rpc.CycleSchedule{
		Date: "2026-12-07", StartMinute: 540, HoursPerDay: 4, Overrides: []*rpc.CycleTiming{{Date: "2026-12-07", Hours: new(int32(16)), StartMinute: new(int32(570))}},
		Dates: []string{"2026-12-07", "2026-12-09"},
	}}
	if _, err := client.CyclePlan(ctx, signed(plan, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	planned := fetch(term, "scheduler")
	if len(planned.Cycles) != 1 || planned.Workload[0].Id != second.Id || len(planned.Cycles[0].Days) != 2 {
		t.Fatalf("unplaced load must come first: %v", planned)
	}
	c1 := planned.Cycles[0]
	if c1.Days[1].Event.Details.Date != "2026-12-08" {
		t.Fatalf("client-supplied dates interrupted the cycle: %v", c1.Days)
	}
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: ordinary.SubjectId, Type: enums.EventType_EVENT_TYPE_CLASS,
		Audiences: ordinary.Audiences, Date: "2026-12-08", StartMinute: &ordinaryStart, DurationMinutes: 45,
	}}, as("scheduler"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ordinary evening workload was accepted on a cycle day: %v", err)
	}
	occupancy = fetch(&rpc.CyclesFetchRequest{TermId: "term", WorkloadIds: []string{first.Id}}, "scheduler")
	if !slices.ContainsFunc(occupancy.BusyDays, func(day *rpc.CycleBusyDay) bool {
		return day.Date == "2026-12-07" && day.Group == "301" && day.Title == "Терапия" && day.CycleId == c1.Id
	}) {
		t.Fatalf("named cycle occupancy: %v", occupancy.BusyDays)
	}
	update := &rpc.CyclePlanRequest{TermId: "term", Cycle: ref(c1.Id, c1.Revision), Schedule: plan.Schedule}
	update.Schedule.StartMinute = 555
	if _, err := client.CyclePlan(ctx, signed(update, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	plan.Workload = loads[1:]
	plan.Schedule = &rpc.CycleSchedule{Date: "2026-12-07", StartMinute: 600, HoursPerDay: 4}
	if _, err := client.CyclePlan(ctx, signed(plan, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	cycle := func(item *rpc.WorkloadItem) *rpc.Cycle {
		t.Helper()
		for _, c := range fetch(department, "head").Cycles {
			if c.Workload.Id == item.Id {
				if c.Schedule != nil {
					t.Fatalf("office controls exposed to department: %v", c)
				}
				return c
			}
		}
		t.Fatal("department cycle missing")
		return nil
	}
	c1, c2 := cycle(first), cycle(second)
	if c1.Days[0].Event.Details.GetStartMinute() != 570 || c1.Days[0].Event.Details.DurationMinutes != 720 ||
		c1.Days[1].Event.Details.GetStartMinute() != 555 || c1.Days[1].Event.Details.DurationMinutes != 90 {
		t.Fatalf("day settings or remaining hours lost: %v", c1.Days)
	}
	doAssign := func(request *rpc.CycleAssignRequest, user string) (*rpc.CycleAssignResponse, error) {
		res, err := client.CycleAssign(ctx, signed(request, as(user)))
		if err != nil {
			return nil, err
		}
		return res.Msg, nil
	}
	assign := &rpc.CycleAssignRequest{DepartmentId: plannerDepartment, Assignments: []*rpc.CycleAssignment{{
		Cycle: ref(c1.Id, c1.Revision), Resources: &rpc.CycleResources{
			RoomIds:   []string{"a"},
			Overrides: []*rpc.CycleResourceOverride{{EventId: c1.Days[1].Event.Id, InstructorId: new("teacher-2"), Rooms: &rpc.ResourceSelection{}}},
		},
	}}}
	if _, err := doAssign(assign, "scheduler"); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("office assigned resources: %v", err)
	}
	if _, err := doAssign(assign, "head"); err != nil {
		t.Fatal(err)
	}
	expectedStatus := enums.EventStatus_EVENT_STATUS_PUBLISHED
	studentDates := func() []string {
		t.Helper()
		out, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
			Personal: true, IncludeDrafts: true, Filter: &pb.ScheduleFilter{DateFrom: "2026-12-01", DateTo: "2026-12-26"},
		}, as("student-2")))
		if err != nil {
			t.Fatal(err)
		}
		var dates []string
		for _, e := range out.Msg.Events {
			if e.CycleId != "" {
				if e.Status != expectedStatus {
					t.Fatalf("unexpected student cycle status: %v", e)
				}
				dates = append(dates, e.Details.Date)
			}
		}
		return dates
	}
	if len(studentDates()) != 0 {
		t.Fatal("partially assigned cycle leaked to students")
	}
	publicDay := c1.Days[0].Event.Id
	publicDayStatus := func() enums.EventStatus {
		t.Helper()
		view, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{
			Filter: &pb.ScheduleFilter{DateFrom: "2026-12-01", DateTo: "2026-12-26", Group: "301"}, OmitFilterOptions: true,
		}, as("")))
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range view.Msg.Events {
			if e.Id == publicDay {
				return e.Status
			}
		}
		return enums.EventStatus_EVENT_STATUS_UNSPECIFIED
	}
	if publicDayStatus() != enums.EventStatus_EVENT_STATUS_UNSPECIFIED {
		t.Fatal("cycle draft appeared in the public group calendar")
	}
	c1 = cycle(first)
	if c1.Days[1].Event.Room != nil || c1.Resources.Overrides[0].Rooms == nil {
		t.Fatal("an explicit empty room selection fell back to the cycle default")
	}
	assign.Assignments[0].Cycle.Revision = c1.Revision
	assign.Assignments[0].Resources.InstructorId = "teacher"
	assign.Assignments[0].Resources.RoomIds = []string{"a"}
	assign.Assignments[0].Resources.Overrides[0].Rooms = &rpc.ResourceSelection{Ids: []string{"b"}}
	firstDay := c1.Days[0].Event.Id
	assign.Assignments[0].Resources.Overrides = append(assign.Assignments[0].Resources.Overrides,
		&rpc.CycleResourceOverride{EventId: firstDay, Rooms: &rpc.ResourceSelection{Ids: []string{"a", "b"}}})
	assign.Assignments = append(assign.Assignments, &rpc.CycleAssignment{
		Cycle: ref(c2.Id, c2.Revision), Resources: &rpc.CycleResources{InstructorId: "teacher", RoomIds: []string{"a"}},
	})
	assign.Preview = true
	assign.Assignments[1].Cycle.Revision++
	if _, err := doAssign(assign, "head"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted stale second cycle: %v", err)
	}
	assign.Assignments[1].Cycle.Revision--
	preview, err := doAssign(assign, "head")
	if err != nil || len(preview.GetWarnings()) < 2 || preview.GetConfirmation() == "" {
		t.Fatalf("shared teacher, room and split-room confirmation: %v %v", preview, err)
	}
	assign.Preview = false
	if _, err := doAssign(assign, "head"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted shared assignments without confirmation: %v", err)
	}
	assign.Confirmation = preview.Confirmation
	if _, err := doAssign(assign, "head"); err != nil {
		t.Fatal(err)
	}
	c1 = cycle(first)
	if !c1.Confirmed || c1.Days[1].Event.Details.InstructorId != "teacher-2" || c1.Days[1].Event.Details.RoomId != "b" ||
		len(c1.Days[0].Event.RoomAllocations) != 2 {
		t.Fatalf("default overwrote per-day resource: %v", c1)
	}
	if dates := studentDates(); !slices.Equal(dates, []string{"2026-12-07", "2026-12-08"}) {
		t.Fatalf("student schedule after publish: %v", dates)
	}
	if publicDayStatus() != enums.EventStatus_EVENT_STATUS_PUBLISHED {
		t.Fatal("published cycle day missing from the public group calendar")
	}
	for _, tc := range []struct {
		kind   enums.ChangeType
		user   string
		direct bool
	}{
		{enums.ChangeType_CHANGE_TYPE_MOVE, "publisher", true},
		{enums.ChangeType_CHANGE_TYPE_ROOM, "teacher", false},
		{enums.ChangeType_CHANGE_TYPE_INSTRUCTOR, "teacher", false},
	} {
		if _, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
			EventId: firstDay, Date: c1.Days[0].Event.Details.Date, Type: tc.kind, DirectMove: tc.direct,
		}, as(tc.user))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("unsupported cycle options for %v: %v", tc.kind, err)
		}
	}
	options, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
		EventId: firstDay, Date: "2026-12-09", Type: enums.ChangeType_CHANGE_TYPE_MOVE,
	}, as("teacher")))
	if err != nil || len(options.Msg.Slots) == 0 || len(options.Msg.Rooms) != 0 ||
		slices.ContainsFunc(options.Msg.Slots, func(slot *rpc.ChangeSlot) bool { return len(slot.RoomIds) != 0 }) {
		t.Fatalf("cycle transfer should only offer times: %v, %v", options, err)
	}
	update.Cycle.Revision = c1.Revision
	if _, err := client.CyclePlan(ctx, signed(update, as("scheduler"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("office edited a confirmed cycle: %v", err)
	}
	board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{TermId: "term", DepartmentId: plannerDepartment, MinBreak: 10}, as("head")))
	if err != nil || len(board.Msg.Lessons) != 0 || len(board.Msg.PublishedEvents) != 0 {
		t.Fatalf("cycle days in ordinary board: %v %v", board, err)
	}
	move := func(event *pb.Event, target string, whole bool) *pb.Change {
		t.Helper()
		r, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
			EventId: event.Id, Revision: event.Revision, RequestingDepartmentId: plannerDepartment, Type: enums.ChangeType_CHANGE_TYPE_MOVE,
			Reason: "Перенос цикла", Date: target, StartMinute: event.Details.StartMinute, WholeCycle: whole,
		}, as("head")))
		if err != nil || r.Msg.Change == nil {
			t.Fatalf("cycle move: %v %v", r, err)
		}
		return r.Msg.Change
	}
	approve := func(change *pb.Change) {
		t.Helper()
		r, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{Id: change.Id, Approve: true}, as("reviewer")))
		if err != nil || r.Msg.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
			t.Fatalf("cycle move decision: %v %v", r, err)
		}
	}
	for _, occupied := range []string{"2026-12-07", "2026-12-10"} {
		day := c1.Days[1].Event
		if _, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
			EventId: day.Id, Revision: day.Revision, RequestingDepartmentId: plannerDepartment, Type: enums.ChangeType_CHANGE_TYPE_MOVE,
			Reason: "Перенос цикла", Date: occupied, StartMinute: day.Details.StartMinute,
		}, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("cycle day could be moved to occupied date %s: %v", occupied, err)
		}
	}
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: ordinary.SubjectId, Type: enums.EventType_EVENT_TYPE_CLASS,
		Audiences: ordinary.Audiences, Date: "2026-12-11", DurationMinutes: 45,
	}}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	options, err = client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
		EventId: firstDay, Date: "2026-12-11", Type: enums.ChangeType_CHANGE_TYPE_MOVE,
	}, as("teacher")))
	if err != nil || len(options.Msg.Slots) != 0 {
		t.Fatalf("offered cycle transfer over an untimed draft: %v, %v", options, err)
	}
	approve(move(c1.Days[1].Event, "2026-12-09", false))
	if dates := studentDates(); !slices.Equal(dates, []string{"2026-12-07", "2026-12-09"}) {
		t.Fatalf("single-day move: %v", dates)
	}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Holidays: []*pb.Holiday{{Date: "2026-12-14", Name: "Выходной"}},
	}}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	whole := move(cycle(first).Days[0].Event, "2026-12-12", true)
	if !slices.Equal(whole.CycleTargetDates, []string{"2026-12-12", "2026-12-15"}) {
		t.Fatalf("whole move must skip Sunday and holidays: %v", whole)
	}
	approve(whole)
	if dates := studentDates(); !slices.Equal(dates, []string{"2026-12-12", "2026-12-15"}) {
		t.Fatalf("whole cycle move: %v", dates)
	}
	c1 = cycle(first)
	pending := move(c1.Days[1].Event, "2026-12-16", false)
	update.Cycle.Revision = c1.Revision
	update.Schedule, update.Remove = nil, true
	if _, err := client.CyclePlan(ctx, signed(update, as("scheduler"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("removed published cycle without publication rights: %v", err)
	}
	if !slices.Equal(studentDates(), []string{"2026-12-12", "2026-12-15"}) || cycle(first).Revision != c1.Revision {
		t.Fatal("denied removal changed the cycle")
	}
	if _, err := client.CyclePlan(ctx, signed(update, as("admin"))); err != nil {
		t.Fatal(err)
	}
	expectedStatus = enums.EventStatus_EVENT_STATUS_CANCELLED
	if !slices.Equal(studentDates(), []string{"2026-12-12", "2026-12-15"}) || publicDayStatus() != expectedStatus {
		t.Fatal("cycle cancellation missing in student or public schedule")
	}
	for i, day := range c1.Days {
		history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: day.Event.Id}, as("admin")))
		if err != nil || len(history.Msg.Changes) == 0 {
			t.Fatalf("cycle cancellation history: %v %v", history, err)
		}
		changes := history.Msg.Changes
		last := changes[len(changes)-1]
		if last.Type != enums.ChangeType_CHANGE_TYPE_CANCEL || last.Status != enums.ChangeStatus_CHANGE_STATUS_APPROVED ||
			last.Before.GetStatus() != enums.EventStatus_EVENT_STATUS_PUBLISHED || last.After.GetStatus() != expectedStatus ||
			last.AuthorId != "admin" || last.Reason == "" {
			t.Fatalf("incorrect cancellation record: %v", last)
		}
		if i == 1 && !slices.ContainsFunc(changes, func(c *pb.Change) bool {
			return c.Id == pending.Id && c.Status == enums.ChangeStatus_CHANGE_STATUS_REJECTED
		}) {
			t.Fatalf("pending transfer not closed on cancellation: %v", changes)
		}
	}
	plan.Workload = loads[:1]
	plan.Schedule.Date = "2026-12-15"
	if _, err := client.CyclePlan(ctx, signed(plan, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	replanned := cycle(first)
	if replanned.Id == c1.Id || replanned.Confirmed || replanned.Resources.InstructorId != "" || len(replanned.Resources.Overrides) != 0 ||
		!slices.Equal(studentDates(), []string{"2026-12-12", "2026-12-15"}) {
		t.Fatalf("cycle must be reassigned after replanning: %v", replanned)
	}
}

func TestCyclePlanRejectsLegacyClinicalLoadWithoutSubgroup(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	if err := db.Exec("UPDATE workload_items SET type = ?, duration_minutes = 90 WHERE id = ?", enums.EventType_EVENT_TYPE_CLINICAL_CYCLE, item.Id).Error; err != nil {
		t.Fatal(err)
	}
	_, err := client.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{
		TermId: item.TermId, Workload: []*rpc.WorkloadRef{{Id: item.Id, Revision: item.Revision}},
		Schedule: &rpc.CycleSchedule{Date: "2026-12-07", StartMinute: 510, HoursPerDay: 2},
	}, as("scheduler")))
	if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "подгруппу") {
		t.Fatalf("clinical cycle without subgroup: %v", err)
	}
	board, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: item.TermId}, as("scheduler")))
	if err != nil || len(board.Msg.Cycles) != 0 || len(board.Msg.Workload) != 1 || board.Msg.Workload[0].DraftHours != 0 {
		t.Fatalf("invalid cycle reserved workload: %v %v", board, err)
	}
}

func TestCycleReassignmentPreservesOtherDays(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixtureWithDirectory(t, testDirectory{sharedTeaching: true})
	row, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
		TermId: item.TermId, SubjectId: item.SubjectId, DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_CYCLE,
		Audiences: item.Audiences, PlannedHours: 8, HoursPerClass: 4,
	}}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{
		TermId: item.TermId, Workload: []*rpc.WorkloadRef{{Id: row.Msg.Item.Id, Revision: row.Msg.Item.Revision}},
		Schedule: &rpc.CycleSchedule{Date: "2026-12-07", StartMinute: 510, HoursPerDay: 4},
	}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	read := func() *rpc.Cycle {
		t.Helper()
		out, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: item.TermId}, as("scheduler")))
		if err != nil || len(out.Msg.Cycles) != 1 || len(out.Msg.Cycles[0].Days) != 2 {
			t.Fatalf("cycle: %v %v", out, err)
		}
		return out.Msg.Cycles[0]
	}
	resources := &rpc.CycleResources{InstructorId: "teacher", RoomIds: []string{"a"}}
	assign := func(cycle *rpc.Cycle) *rpc.Cycle {
		t.Helper()
		if _, err := client.CycleAssign(ctx, signed(&rpc.CycleAssignRequest{
			DepartmentId: plannerDepartment, Assignments: []*rpc.CycleAssignment{{
				Cycle: &rpc.WorkloadRef{Id: cycle.Id, Revision: cycle.Revision}, Resources: resources,
			}},
		}, as("head"))); err != nil {
			t.Fatal(err)
		}
		return read()
	}
	cycle := assign(read())
	first, second := cycle.Days[0].Event, cycle.Days[1].Event
	request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: second.Id, Revision: second.Revision, Date: "2026-12-09", StartMinute: second.Details.StartMinute,
		Type: enums.ChangeType_CHANGE_TYPE_MOVE, Reason: "Перенос", RequestingDepartmentId: plannerDepartment,
	}, as("head")))
	if err != nil || request.Msg.Change == nil {
		t.Fatalf("transfer: %v %v", request, err)
	}
	override := &rpc.CycleResourceOverride{EventId: first.Id, InstructorId: new("teacher-2")}
	resources.Overrides = []*rpc.CycleResourceOverride{override}
	cycle = assign(cycle)
	override.Rooms = &rpc.ResourceSelection{Ids: []string{"b"}}
	cycle = assign(cycle)
	if !cycle.Confirmed || cycle.Days[0].Event.Revision != first.Revision+2 || cycle.Days[1].Event.Revision != second.Revision {
		t.Fatalf("only the reassigned day should be revised: %v", cycle.Days)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: first.Id}, as("admin")))
	if err != nil || len(history.Msg.Changes) != 2 {
		t.Fatalf("reassignment history: %v %v", history, err)
	}
	teacher, room := history.Msg.Changes[0], history.Msg.Changes[1]
	if teacher.Type != enums.ChangeType_CHANGE_TYPE_INSTRUCTOR || teacher.Before.Details.InstructorId != "teacher" ||
		teacher.After.Details.InstructorId != "teacher-2" || room.Type != enums.ChangeType_CHANGE_TYPE_ROOM ||
		room.Before.Details.RoomId != "a" || room.After.Details.RoomId != "b" {
		t.Fatalf("reassignment snapshots: %v", history.Msg.Changes)
	}
	for _, change := range history.Msg.Changes {
		if change.AuthorId != "head" || change.Reason == "" || change.Status != enums.ChangeStatus_CHANGE_STATUS_APPROVED ||
			change.After.Revision != change.Before.Revision+1 || change.After.Status != enums.EventStatus_EVENT_STATUS_PUBLISHED {
			t.Fatalf("reassignment details: %v", change)
		}
	}
	decision, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{Id: request.Msg.Change.Id, Approve: true}, as("reviewer")))
	if err != nil || decision.Msg.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED || read().Days[1].Event.Details.Date != "2026-12-09" {
		t.Fatalf("transfer of an unchanged day: %v %v", decision, err)
	}
}

func TestCycleChargesEverySelectedGroup(t *testing.T) {
	ctx := t.Context()
	client, as, ordinary := plannerFixture(t)
	if _, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{
		Faculty: &rpc.Faculty{Id: "medicine", Name: "Лечебный факультет"},
	}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	for i, group := range []string{"301", "402"} {
		if _, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: &rpc.CoursePlan{
			Id: "plan-" + group, TermId: ordinary.TermId, FacultyId: "medicine", Course: int32(i + 3), Groups: []string{group},
			DateFrom: ordinary.DateFrom, DateTo: ordinary.DateTo,
			Calendar: []*rpc.CoursePeriod{{Type: enums.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: ordinary.DateFrom, DateTo: ordinary.DateTo}},
			Disciplines: []*rpc.CourseDiscipline{{Id: "cycle", SubjectId: ordinary.SubjectId, DepartmentId: plannerDepartment,
				Type: enums.EventType_EVENT_TYPE_CYCLE, PlannedHours: 9, HoursPerClass: 4}},
		}}, as("admin"))); err != nil {
			t.Fatal(err)
		}
	}
	workload, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	var refs []*rpc.WorkloadRef
	for _, item := range workload.Msg.Items {
		if item.CoursePlanId != "" && item.Type == enums.EventType_EVENT_TYPE_CYCLE {
			refs = append(refs, &rpc.WorkloadRef{Id: item.Id, Revision: item.Revision})
		}
	}
	if len(refs) != 2 {
		t.Fatalf("expected two cycles inherited from plans: %v", workload.Msg.Items)
	}
	plan := &rpc.CyclePlanRequest{TermId: "term", Workload: refs, Schedule: &rpc.CycleSchedule{
		Date: "2026-12-05", StartMinute: 540, HoursPerDay: 4, Overrides: []*rpc.CycleTiming{{Date: "2026-12-05", Hours: new(int32(2))}},
	}}
	refs[1].Revision++
	if _, err := client.CyclePlan(ctx, signed(plan, as("scheduler"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted stale second workload: %v", err)
	}
	refs[1].Revision--
	if _, err := client.CyclePlan(ctx, signed(plan, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	out, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil || len(out.Msg.Cycles) != 1 {
		t.Fatalf("shared cycle: %v %v", out, err)
	}
	cycle := out.Msg.Cycles[0]
	if len(cycle.Workloads) != 2 || len(cycle.Days) != 3 || cycle.Days[1].Event.Details.Date != "2026-12-07" || cycle.Days[2].Event.Details.DurationMinutes != 135 {
		t.Fatalf("shared cycle dates, hours and workload: %v", cycle)
	}
	for _, event := range cycle.Days {
		if len(event.Event.Details.Audiences) != 2 {
			t.Fatalf("cycle day must include both groups: %v", event)
		}
	}
	for _, item := range cycle.Workloads {
		if item.DraftHours != 9 || item.PublishedHours != 0 {
			t.Fatalf("cycle did not charge each group its full plan: %v", item)
		}
	}
	day := cycle.Days[1].Event
	if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: day.Id, Revision: day.Revision, AllowUnlinkedDraft: true}, as("scheduler"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("single cycle day removed from the grid: %v", err)
	}
	request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: day.Id, Revision: day.Revision, RequestingDepartmentId: plannerDepartment, Type: enums.ChangeType_CHANGE_TYPE_MOVE,
		Reason: "Нужен другой учебный день", Date: "2026-12-09", StartMinute: day.Details.StartMinute,
	}, as("head")))
	if err != nil || request.Msg.Change == nil {
		t.Fatalf("request for a draft cycle day: %v %v", request, err)
	}
	decision, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{Id: request.Msg.Change.Id, Approve: true}, as("reviewer")))
	if err != nil || decision.Msg.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("approve an unpublished day move: %v %v", decision, err)
	}
	out, err = client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	cycle = out.Msg.Cycles[0]
	if cycle.Confirmed || cycle.Days[2].Event.Id != day.Id || !slices.Equal(cycle.Schedule.Dates, []string{"2026-12-05", "2026-12-08", "2026-12-09"}) {
		t.Fatalf("moved draft dates not retained: %v", cycle)
	}
	if _, err := client.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{TermId: "term", Cycle: &rpc.WorkloadRef{Id: cycle.Id, Revision: cycle.Revision}, Schedule: cycle.Schedule}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	out, err = client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	cycle = out.Msg.Cycles[0]
	if cycle.Days[2].Event.Id != day.Id || cycle.Days[2].Event.Details.Date != "2026-12-09" {
		t.Fatalf("saving an unchanged cycle discarded the agreed date: %v", cycle)
	}
	if _, err := client.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{TermId: "term", Cycle: &rpc.WorkloadRef{Id: cycle.Id, Revision: cycle.Revision}, Remove: true}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	after, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil || len(after.Msg.Cycles) != 0 || slices.ContainsFunc(after.Msg.Workload, func(w *rpc.WorkloadItem) bool { return w.DraftHours != 0 || w.PublishedHours != 0 }) {
		t.Fatalf("removed shared cycle did not release its load: %v %v", after, err)
	}
}

func TestJointCycleRoomCapacityAndDates(t *testing.T) {
	ctx := t.Context()
	client, as, ordinary := plannerFixture(t)
	const smallRoom = "small-cycle-room"
	const firstSharedRoom = "cycle-room-15"
	const secondSharedRoom = "cycle-room-20"
	const firstPrivateRoom = "cycle-room-16"
	const secondPrivateRoom = "cycle-room-one"
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Rooms: []*pb.Room{
			{Id: smallRoom, Name: "25 мест", Capacity: 25, Site: &pb.Site{Id: "site"}, ClosesAt: 1335},
			{Id: firstSharedRoom, Name: "15 мест", Capacity: 15, Site: &pb.Site{Id: "site"}, ClosesAt: 1335},
			{Id: secondSharedRoom, Name: "20 мест", Capacity: 20, Site: &pb.Site{Id: "site"}, ClosesAt: 1335},
			{Id: firstPrivateRoom, Name: "16 мест", Capacity: 16, Site: &pb.Site{Id: "site"}, ClosesAt: 1335},
			{Id: secondPrivateRoom, Name: "1 место", Capacity: 1, Site: &pb.Site{Id: "site"}, ClosesAt: 1335},
		},
	}}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{smallRoom, firstSharedRoom, secondSharedRoom, firstPrivateRoom, secondPrivateRoom} {
		if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{
			Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: id}, Assigned: true,
		}, as("scheduler"))); err != nil {
			t.Fatal(err)
		}
	}
	place := func(group, date string, course int32) *rpc.WorkloadItem {
		t.Helper()
		saved, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
			TermId: "term", SubjectId: ordinary.SubjectId, DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_CYCLE,
			Audiences: []*pb.Audience{{Group: group, Course: course}}, PlannedHours: 8, HoursPerClass: 4,
		}}, as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		item := saved.Msg.Item
		if _, err := client.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{TermId: "term",
			Workload: []*rpc.WorkloadRef{{Id: item.Id, Revision: item.Revision}},
			Schedule: &rpc.CycleSchedule{Date: date, StartMinute: 540, HoursPerDay: 4},
		}, as("scheduler"))); err != nil {
			t.Fatal(err)
		}
		return item
	}
	first, second, unrelated := place("301", "2026-12-07", 3), place("402", "2026-12-07", 4), place("301", "2026-12-14", 3)
	third := place("503", "2026-12-07", 5)
	cycles := make(map[string]*rpc.Cycle)
	fetch := func(ids ...string) *rpc.CyclesFetchResponse {
		t.Helper()
		board, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term", DepartmentId: plannerDepartment,
			CycleIds: ids}, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		for _, cycle := range board.Msg.Cycles {
			cycles[cycle.Workload.Id] = cycle
		}
		return board.Msg
	}
	fetch()
	assignment := func(item *rpc.WorkloadItem, room string) *rpc.CycleAssignment {
		cycle := cycles[item.Id]
		if cycle == nil {
			t.Fatalf("missing cycle for %s", item.Id)
		}
		return &rpc.CycleAssignment{Cycle: &rpc.WorkloadRef{Id: cycle.Id, Revision: cycle.Revision},
			Resources: &rpc.CycleResources{InstructorId: "teacher", RoomIds: []string{room}}}
	}
	saved := assignment(first, smallRoom)
	if _, err := client.CycleAssign(ctx, signed(&rpc.CycleAssignRequest{DepartmentId: plannerDepartment,
		Assignments: []*rpc.CycleAssignment{saved}}, as("head"))); err != nil {
		t.Fatal(err)
	}
	resource := func(options []*rpc.ResourceOption, id string) *rpc.ResourceOption {
		t.Helper()
		for _, option := range options {
			if option.Id == id {
				return option
			}
		}
		t.Fatalf("missing resource %s in %v", id, options)
		return nil
	}
	fetch(cycles[second.Id].Id)
	day := cycles[second.Id].Days[0]
	if teacher := resource(day.Instructors, "teacher"); teacher.Blocker != "" ||
		!strings.Contains(teacher.Warning, "07.12 · 09:00–12:00 · Цикл · Терапия · 301 · Корпус · 25 мест") {
		t.Fatalf("teacher should be available for a second cycle with details of the first: %v", teacher)
	}
	if room := resource(day.Rooms, smallRoom); room.Blocker == "" {
		t.Fatalf("the saved cycle should occupy room seats during individual selection: %v", room)
	}
	options := fetch(cycles[first.Id].Id, cycles[second.Id].Id)
	for _, cycle := range options.Cycles {
		hasOptions := len(cycle.Days[0].Rooms) > 0
		if hasOptions != (cycle.Workload.Id == first.Id || cycle.Workload.Id == second.Id) {
			t.Fatalf("resource options on wrong cycle: %v", cycle)
		}
	}
	day = cycles[second.Id].Days[0]
	if teacher, room := resource(day.Instructors, "teacher"), resource(day.Rooms, smallRoom); teacher.Blocker != "" || teacher.Warning != "" || room.Blocker != "" || room.Warning != "" {
		t.Fatalf("the selected saved cycle was counted in joint selection: %v %v", teacher, room)
	}
	if !slices.ContainsFunc(options.Rooms, func(r *pb.Room) bool { return r.Id == smallRoom && r.Capacity == 25 }) {
		t.Fatal("room capacity missing from selection")
	}
	req := &rpc.CycleAssignRequest{DepartmentId: plannerDepartment, Preview: true,
		Assignments: []*rpc.CycleAssignment{assignment(first, smallRoom), assignment(second, smallRoom)}}
	if _, err := client.CycleAssign(ctx, signed(req, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("combined 32 students fit in a room of 25: %v", err)
	}
	assess := func(assignments ...*rpc.CycleAssignment) *rpc.CycleAssignResponse {
		t.Helper()
		res, err := client.CycleAssign(ctx, signed(&rpc.CycleAssignRequest{
			DepartmentId: plannerDepartment, Preview: true, AssessResources: true, Assignments: assignments,
			InstructorOptionsForEvent: new(""), RoomOptionsForEvent: new(""),
		}, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	check := assess(req.Assignments...)
	if check.Confirmation != "" || !strings.Contains(check.Days[cycles[first.Id].Days[0].Event.Id].RoomProblem, "мест") {
		t.Fatalf("room shortage missing from editable joint preview: %v", check)
	}
	for _, d := range check.Days {
		if teacher := resource(d.Instructors, "teacher"); teacher.Blocker != "" || !strings.Contains(teacher.Warning, "Цикл · Терапия") || d.InstructorProblem != "" {
			t.Fatalf("a joint teacher should remain available with a warning about the other cycle: %v", d)
		}
	}
	firstDay := cycles[first.Id].Days[0].Event.Id
	if room := resource(check.Days[firstDay].Rooms, smallRoom); room.Blocker == "" || resource(check.Days[firstDay].Rooms, "a").Blocker != "" {
		t.Fatalf("single-room choices did not use both groups: %v", check.Days[firstDay])
	}
	joint := []*rpc.CycleAssignment{assignment(first, "a"), assignment(second, "a"), assignment(third, "b")}
	for _, d := range assess(joint...).Days {
		if teacher := resource(d.Instructors, "teacher"); !strings.Contains(teacher.Blocker, "двух циклов") || teacher.Warning != "" {
			t.Fatalf("a third selected simultaneous cycle must be blocked in the picker: %v", d)
		}
	}
	thirdDay := cycles[third.Id].Days[0].Event.Id
	joint[2].Resources.Overrides = []*rpc.CycleResourceOverride{{EventId: thirdDay, InstructorId: new("")}}
	byDay := assess(joint...).Days
	if option := resource(byDay[firstDay].Instructors, "teacher"); option.Blocker != "" || byDay[cycles[third.Id].Days[1].Event.Id].InstructorProblem == "" {
		t.Fatalf("an explicit override must only release its own date: %v", byDay)
	}
	req.Assignments = []*rpc.CycleAssignment{assignment(first, "a"), assignment(unrelated, "a")}
	if _, err := client.CycleAssign(ctx, signed(req, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("joint assignment accepted disjoint dates: %v", err)
	}
	req.Assignments[1] = assignment(second, "a")
	preview, err := client.CycleAssign(ctx, signed(req, as("head")))
	if err != nil || len(preview.Msg.Warnings) == 0 || preview.Msg.Confirmation == "" {
		t.Fatalf("room of 40 must accept 32 students with a warning: %v %v", preview, err)
	}
	roomIDs := []string{firstSharedRoom, secondSharedRoom}
	for _, selected := range req.Assignments {
		selected.Resources.RoomIds = roomIDs
	}
	checkAllocations := func(dayID string, allocations []*pb.RoomAllocation, rooms []string, seats []int32) {
		t.Helper()
		if len(allocations) != len(rooms) {
			t.Fatalf("incorrect number of rooms for day %s: %v", dayID, allocations)
		}
		for i, a := range allocations {
			if a.GetRoom().GetId() != rooms[i] || a.GetSeats() != seats[i] {
				t.Fatalf("incorrect allocation for day %s: %v, want %v seats in %v", dayID, allocations, seats, rooms)
			}
		}
	}
	wantSeats := map[string][]int32{first.Id: {14, 6}, second.Id: {1, 11}}
	check = assess(req.Assignments...)
	for id, seats := range wantSeats {
		for _, day := range cycles[id].Days {
			checkAllocations(day.Event.Id, check.Days[day.Event.Id].GetRoomAllocations(), roomIDs, seats)
		}
	}
	resources := req.Assignments[0].Resources
	resources.Overrides = []*rpc.CycleResourceOverride{{EventId: firstDay, Rooms: &rpc.ResourceSelection{Ids: []string{firstSharedRoom, "missing-room"}}}}
	blockedDay := assess(req.Assignments...).Days[firstDay]
	if blockedDay.GetRoomProblem() == "" || len(blockedDay.GetRoomAllocations()) != 0 {
		t.Fatalf("blocked room selection returned allocations: %v", blockedDay)
	}
	resources.Overrides = nil
	preview, err = client.CycleAssign(ctx, signed(req, as("head")))
	if err != nil || len(preview.Msg.Warnings) == 0 || preview.Msg.Confirmation == "" {
		t.Fatalf("rooms of 15 and 20 must accept 32 students split across both cycles: %v %v", preview, err)
	}
	req.Preview, req.Confirmation = false, preview.Msg.Confirmation
	if _, err := client.CycleAssign(ctx, signed(req, as("head"))); err != nil {
		t.Fatal(err)
	}
	fetch(cycles[third.Id].Id)
	for _, item := range []*rpc.WorkloadItem{first, second} {
		cycle := cycles[item.Id]
		if !cycle.Confirmed || cycle.Resources.InstructorId != "teacher" || !slices.Equal(cycle.Resources.RoomIds, roomIDs) {
			t.Fatalf("joint resources were not saved on cycle %s: %v", item.Id, cycle)
		}
		for _, day := range cycle.Days {
			checkAllocations(day.Event.Id, day.Event.RoomAllocations, roomIDs, wantSeats[item.Id])
		}
	}
	if teacher := resource(cycles[third.Id].Days[0].Instructors, "teacher"); !strings.Contains(teacher.Blocker, "Цикл · Терапия · 301") || !strings.Contains(teacher.Blocker, "Цикл · Терапия · 402") {
		t.Fatalf("a teacher with two simultaneous cycles must be unavailable: %v", teacher)
	}
	thirdAssignment := assignment(third, "a")
	thirdAssignment.Resources.RoomIds = nil
	req.Assignments, req.Preview, req.Confirmation = []*rpc.CycleAssignment{thirdAssignment}, true, ""
	if _, err := client.CycleAssign(ctx, signed(req, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a third simultaneous cycle was accepted: %v", err)
	}

	class := &pb.EventInput{TermId: "term", SubjectId: ordinary.SubjectId, Type: enums.EventType_EVENT_TYPE_CLASS,
		Audiences: []*pb.Audience{{Group: "402", Course: 4}}, RoomId: "b", InstructorId: "teacher",
		Date: "2026-12-14", StartMinute: new(int32(570)), DurationMinutes: 45}
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: class}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	onClass := assignment(unrelated, "a")
	d := assess(onClass).Days[cycles[unrelated.Id].Days[0].Event.Id]
	const classConflict = "14.12 · Терапия в 09:30–10:15 · Корпус · Ауд. 102"
	if d.RoomProblem != "" || d.InstructorProblem != classConflict {
		t.Fatalf("class conflict marked on the wrong resource: %v", d)
	}
	if teacher := resource(d.Instructors, "teacher"); teacher.Blocker != d.InstructorProblem || teacher.Warning != "" {
		t.Fatalf("unexpected blocked class message: %v", teacher)
	}
	if _, err := client.CycleAssign(ctx, signed(&rpc.CycleAssignRequest{DepartmentId: plannerDepartment, Assignments: []*rpc.CycleAssignment{onClass}}, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("cycle assignment over an ordinary class was written: %v", err)
	}
	class.Date, class.Audiences[0].Group = "2026-12-07", "777"
	class.StartMinute = new(int32(780))
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: class}, as("scheduler"))); connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "цикл и пару") {
		t.Fatalf("ordinary class draft could bypass a teacher's assigned cycle: %v", err)
	}

	firstSplit, secondSplit := assignment(first, firstSharedRoom), assignment(second, firstSharedRoom)
	firstSplit.Resources.RoomIds = append(firstSplit.Resources.RoomIds, firstPrivateRoom)
	short := assess(firstSplit, secondSplit)
	if short.Confirmation != "" || !strings.Contains(short.Days[firstDay].RoomProblem, "мест") {
		t.Fatalf("31 seats should not fit 32 students: %v", short)
	}
	secondSplit.Resources.RoomIds = append(secondSplit.Resources.RoomIds, secondPrivateRoom)
	previewSplit := assess(firstSplit, secondSplit)
	if previewSplit.Confirmation == "" {
		t.Fatalf("each cycle should leave space in the shared room for the other: %v", previewSplit)
	}
	wantSplit := []struct {
		workload *rpc.WorkloadItem
		room     string
		seats    []int32
	}{
		{first, firstPrivateRoom, []int32{4, 16}},
		{second, secondPrivateRoom, []int32{11, 1}},
	}
	for _, want := range wantSplit {
		for _, day := range cycles[want.workload.Id].Days {
			checkAllocations(day.Event.Id, previewSplit.Days[day.Event.Id].GetRoomAllocations(), []string{firstSharedRoom, want.room}, want.seats)
		}
	}
	req.Assignments, req.Preview, req.Confirmation = []*rpc.CycleAssignment{firstSplit, secondSplit}, false, previewSplit.Confirmation
	if _, err := client.CycleAssign(ctx, signed(req, as("head"))); err != nil {
		t.Fatal(err)
	}
	fetch()
	for _, want := range wantSplit {
		for _, day := range cycles[want.workload.Id].Days {
			checkAllocations(day.Event.Id, day.Event.RoomAllocations, []string{firstSharedRoom, want.room}, want.seats)
		}
	}
}
