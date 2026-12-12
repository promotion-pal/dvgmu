package grpc_test

import (
	"slices"
	"testing"

	"connectrpc.com/connect"
	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestCycleTransferReplacesStaleRequestOnlyWhenValid(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	load, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
		TermId: item.TermId, SubjectId: item.SubjectId, DepartmentId: plannerDepartment, Audiences: item.Audiences,
		Type: enums.EventType_EVENT_TYPE_CYCLE, PlannedHours: 8, HoursPerClass: 4,
	}}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{
		TermId: item.TermId, Workload: []*rpc.WorkloadRef{{Id: load.Msg.Item.Id, Revision: load.Msg.Item.Revision}},
		Schedule: &rpc.CycleSchedule{Date: "2026-12-07", StartMinute: 540, HoursPerDay: 4},
	}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	cycle := func() *rpc.Cycle {
		t.Helper()
		result, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: item.TermId, DepartmentId: plannerDepartment}, as("head")))
		if err != nil || len(result.Msg.Cycles) != 1 || len(result.Msg.Cycles[0].Days) != 2 {
			t.Fatalf("read cycle: %v, %v", result, err)
		}
		return result.Msg.Cycles[0]
	}
	c := cycle()
	assign, err := client.CycleAssign(ctx, signed(&rpc.CycleAssignRequest{
		DepartmentId: plannerDepartment, Assignments: []*rpc.CycleAssignment{{
			Cycle: &rpc.WorkloadRef{Id: c.Id, Revision: c.Revision}, Resources: &rpc.CycleResources{RoomIds: []string{"a"}},
		}},
	}, as("head")))
	if err != nil || len(assign.Msg.Warnings) != 0 {
		t.Fatalf("assign cycle room: %v, %v", assign, err)
	}
	c = cycle()
	first, second := c.Days[0].Event, c.Days[1].Event
	const blocked = "2026-12-16"
	create := func(day string, whole bool) (*connect.Response[rpc.ChangeCreateResponse], error) {
		return client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
			EventId: first.Id, Revision: first.Revision, Type: enums.ChangeType_CHANGE_TYPE_MOVE,
			RequestingDepartmentId: plannerDepartment, Date: day, StartMinute: first.Details.StartMinute,
			WholeCycle: whole, Reason: "Перенос цикла",
		}, as("head")))
	}
	initial, err := create("2026-12-11", true)
	if err != nil || initial.Msg.GetChange().GetStatus() != enums.ChangeStatus_CHANGE_STATUS_PENDING {
		t.Fatalf("create whole-cycle request: %v, %v", initial, err)
	}
	if _, err := create("2026-12-17", false); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("valid whole-cycle request should still block an overlapping move: %v", err)
	}
	if err := db.Exec("UPDATE events SET revision = revision + 1 WHERE id = ?", second.Id).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Bookings: []*pb.Booking{{Id: "cycle-blocker", Date: blocked, RoomId: "a", StartMinute: 540, DurationMinutes: 45, Title: "Бронь"}},
	}}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	if result, err := create(blocked, true); err != nil || result.Msg.Change != nil || len(result.Msg.Issues) == 0 {
		t.Fatalf("blocked replacement: %v, %v", result, err)
	}
	queue := func() []*pb.Change {
		t.Helper()
		result, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{RequestingDepartmentId: new(int32(plannerDepartment))}, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg.Changes
	}
	if changes := queue(); len(changes) != 1 || changes[0].Status != enums.ChangeStatus_CHANGE_STATUS_PENDING {
		t.Fatalf("blocked replacement changed the existing request: %v", changes)
	}
	if result, err := create("2026-12-17", false); err != nil || result.Msg.GetChange().GetStatus() != enums.ChangeStatus_CHANGE_STATUS_PENDING {
		t.Fatalf("replace stale whole-cycle request with single-day request: %v, %v", result, err)
	}
	if changes := queue(); len(changes) != 2 || !slices.ContainsFunc(changes, func(change *pb.Change) bool {
		return change.Id == initial.Msg.Change.Id && change.Status == enums.ChangeStatus_CHANGE_STATUS_REJECTED && change.ReviewerId == "schedula"
	}) {
		t.Fatalf("stale request was not archived: %v", changes)
	}
}

func TestDepartmentTransferRequests(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	dates := []string{"2026-12-07", "2026-12-21"}
	placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: item.DateFrom, DepartmentId: plannerDepartment,
			Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_EVEN}},
		StartMinute: 510, SelectedDates: dates, RequestId: "12345678-1000-4000-8000-000000000003",
	}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	first, second := placed.Msg.EventIds[0], placed.Msg.EventIds[1]
	pick := &rpc.ChangeOptionsFetchRequest{Date: dates[1], EventId: first,
		Type: enums.ChangeType_CHANGE_TYPE_MOVE, RequestingDepartmentId: plannerDepartment}
	options, err := client.ChangeOptionsFetch(ctx, signed(pick, as("head")))
	if err != nil || len(options.Msg.Slots) == 0 || slices.ContainsFunc(options.Msg.Slots, func(slot *rpc.ChangeSlot) bool {
		return slot.StartMinute <= 615 || len(slot.RoomIds) != 0
	}) {
		t.Fatalf("department slots overlap a lesson or expose room choices: %v, %v", options, err)
	}
	if _, err := client.ChangeOptionsFetch(ctx, signed(pick, as("foreign-head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("foreign department requested slots: %v", err)
	}
	board := func() *rpc.DepartmentBoardFetchResponse {
		t.Helper()
		r, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10}, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg
	}
	start := int32(620)
	move := &rpc.ChangeCreateRequest{Type: enums.ChangeType_CHANGE_TYPE_MOVE, RequestingDepartmentId: plannerDepartment,
		EventId: first, Revision: 1, Date: dates[1], StartMinute: &start, Reason: "  Учебная практика  "}
	create := func(user string) *pb.Change {
		t.Helper()
		r, err := client.ChangeCreate(ctx, signed(move, as(user)))
		if err != nil || r.Msg.Change == nil {
			t.Fatalf("submit: %v %v", r, err)
		}
		return r.Msg.Change
	}
	deniedCreate := func(user string, code connect.Code) {
		t.Helper()
		if _, err := client.ChangeCreate(ctx, signed(move, as(user))); connect.CodeOf(err) != code {
			t.Fatalf("%s create: %v", user, err)
		}
	}
	for _, user := range []string{"foreign-head", "teacher", "student", "reviewer"} {
		deniedCreate(user, connect.CodePermissionDenied)
	}
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	move.RequestingDepartmentId = foreign
	deniedCreate("foreign-head", connect.CodePermissionDenied)
	move.RequestingDepartmentId = plannerDepartment
	move.RoomId = "a"
	deniedCreate("head", connect.CodeInvalidArgument)
	move.RoomId, move.Reason = "", "  "
	deniedCreate("head", connect.CodeInvalidArgument)
	move.Reason = "  Учебная практика  "
	for _, blocked := range []int32{505, 510, 615, 1320} {
		start = blocked
		r, err := client.ChangeCreate(ctx, signed(move, as("head")))
		if err != nil || r.Msg.Change != nil || len(r.Msg.Issues) == 0 {
			t.Fatalf("blocked start %d: %v %v", start, r, err)
		}
	}
	start = 620
	req := create("head")
	if req.Reason != "Учебная практика" || req.RequestingDepartmentId != plannerDepartment || req.CanDecide || req.ReviewStep != 0 ||
		!slices.Equal(req.SeriesDates, dates) {
		t.Fatalf("request: %v", req)
	}
	deniedCreate("head", connect.CodeAlreadyExists)
	queue := func(user string, dep int32, count int) []*pb.Change {
		t.Helper()
		r, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{RequestingDepartmentId: &dep}, as(user)))
		if count < 0 {
			if connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s read queue %d: %v", user, dep, err)
			}
			return nil
		}
		if err != nil || len(r.Msg.Changes) != count {
			t.Fatalf("%s queue: %v %v", user, r, err)
		}
		return r.Msg.Changes
	}
	queue("head", 0, -1)
	queue("foreign-head", plannerDepartment, -1)
	queue("foreign-head", foreign, 0)
	queue("student", plannerDepartment, -1)
	if c := queue("head-colleague", plannerDepartment, 1)[0]; c.Id != req.Id || !slices.Equal(c.SeriesDates, dates) || !queue("reviewer", 0, 1)[0].CanDecide {
		t.Fatal("wrong queue visibility")
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: first}, as("reviewer")))
	if err != nil || len(history.Msg.Changes) != 1 || history.Msg.Changes[0].Id != req.Id {
		t.Fatalf("office event history: %v %v", history, err)
	}
	individual, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{}, as("reviewer")))
	if err != nil || len(individual.Msg.Changes) != 0 {
		t.Fatalf("individual queue: %v %v", individual, err)
	}
	if b := board(); len(b.Lessons) != 1 || b.Lessons[0].Events[0].Details.Date != dates[0] {
		t.Fatalf("pending move applied: %v", b)
	}
	decision := &rpc.ChangeDecideRequest{Id: req.Id}
	decide := func(user string) (*rpc.ChangeDecideResponse, error) {
		r, err := client.ChangeDecide(ctx, signed(decision, as(user)))
		if err != nil {
			return nil, err
		}
		return r.Msg, nil
	}
	for _, u := range []string{"head", "head-colleague", "kafedra-reviewer", "scheduler"} {
		if _, err := decide(u); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s decided: %v", u, err)
		}
	}
	decision.Decision = "  "
	if _, err := decide("reviewer"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("blank rejection: %v", err)
	}
	decision.Decision = "Группа на практике"
	if _, err := decide("reviewer"); err != nil {
		t.Fatal(err)
	}
	if c := queue("head-colleague", plannerDepartment, 1)[0]; c.Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED || c.Decision != decision.Decision {
		t.Fatalf("missing rejection: %v", c)
	}

	req = create("head")
	move.EventId = second
	competing := create("head-colleague")
	decision = &rpc.ChangeDecideRequest{Id: req.Id, Approve: true}
	approved, err := decide("reviewer")
	if err != nil || approved.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("approval: %v %v", approved, err)
	}
	if _, err = decide("reviewer"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("replayed decision: %v", err)
	}
	decision.Id = competing.Id
	if r, err := decide("reviewer"); err != nil || r.Change != nil || len(r.Issues) == 0 {
		t.Fatalf("new conflict: %v %v", r, err)
	}
	b := board()
	if len(b.Lessons) != 2 {
		t.Fatalf("single-date move: %v", b.Lessons)
	}
	for _, l := range b.Lessons {
		e := l.Events[0]
		if e.Details.Date != dates[1] || e.DepartmentId != plannerDepartment || e.Status != enums.EventStatus_EVENT_STATUS_DRAFT {
			t.Fatalf("ownership or date: %v", e)
		}
		if e.Id == first && (e.Revision != 2 || e.SeriesId != "" || e.Details.GetStartMinute() != 620) ||
			e.Id == second && (e.Revision != 1 || e.SeriesId == "" || e.Details.GetStartMinute() != 510) {
			t.Fatalf("wrong occurrence: %v", e)
		}
	}
	if !slices.ContainsFunc(queue("head", plannerDepartment, 3), func(c *pb.Change) bool {
		return c.Id == req.Id && c.Status == enums.ChangeStatus_CHANGE_STATUS_APPROVED && slices.Equal(c.SeriesDates, dates)
	}) {
		t.Fatal("original series dates missing after the moved lesson left the series")
	}
	decision.Approve, decision.Decision = false, "Время уже занято"
	if _, err := decide("reviewer"); err != nil {
		t.Fatal(err)
	}
	start = 750
	stale := create("head")
	assign := &rpc.DepartmentAssignRequest{Board: &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10},
		Members: []*rpc.WorkloadRef{{Id: second, Revision: 1}}, Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "a"}}
	if _, err = client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	decision = &rpc.ChangeDecideRequest{Id: stale.Id, Approve: true}
	if _, err := decide("reviewer"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale move: %v", err)
	}
	deniedCreate("head", connect.CodeFailedPrecondition)
	move.Revision = 2
	replacement := create("head")
	if replacement.Id == stale.Id || replacement.Before.Revision != 2 || !slices.ContainsFunc(queue("head", plannerDepartment, 5), func(c *pb.Change) bool {
		return c.Id == stale.Id && c.Status == enums.ChangeStatus_CHANGE_STATUS_REJECTED && c.ReviewerId == "schedula" &&
			c.DecidedAt != "" && c.Decision != "" && c.Before.Revision == 1 && c.After.Details.GetStartMinute() == start
	}) {
		t.Fatalf("stale move was not archived on resubmission: %v", replacement)
	}
	deniedCreate("head", connect.CodeAlreadyExists)
	if _, err := decide("reviewer"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("superseded move was reopened: %v", err)
	}
	decision.Id = replacement.Id
	decision.Approve, decision.Decision = false, "Назначения изменились"
	if _, err := decide("reviewer"); err != nil {
		t.Fatal(err)
	}
	assign.Members[0].Revision = 2
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err = client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: second, Revision: 3}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v %v", pub, err)
	}
	move.Revision = pub.Msg.Events[0].Revision
	req = create("head")
	decision = &rpc.ChangeDecideRequest{Id: req.Id, Approve: true}
	if r, err := decide("reviewer"); err != nil || r.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("published move: %v %v", r, err)
	}
	b = board()
	if len(b.PublishedEvents) != 1 || b.PublishedEvents[0].Details.GetStartMinute() != 750 || b.PublishedEvents[0].Details.RoomId != "a" || b.PublishedEvents[0].Details.InstructorId != "teacher" {
		t.Fatalf("published event: %v", b.PublishedEvents)
	}
	res, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil || res.Msg.Items[0].DraftHours != 2 || res.Msg.Items[0].PublishedHours != 2 {
		t.Fatalf("workload: %v %v", res, err)
	}
	migrations := testMigrations(t, db)
	if _, err := migrations.Down(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(queue("head", plannerDepartment, 6), func(c *pb.Change) bool {
		return c.Id == approved.Change.Id && slices.Equal(c.SeriesDates, dates)
	}) {
		t.Fatal("original and remaining dates were not restored for the legacy request")
	}
}
