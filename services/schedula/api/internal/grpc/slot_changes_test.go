package grpc_test

import (
	"crypto/rand"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestProposalSlotsStayWithinTeachingDay(t *testing.T) {
	ctx := t.Context()
	client, as, _ := plannerFixture(t)
	const day = "2026-12-07"
	details := &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_EXAM,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
		DurationMinutes: 90, RoomId: "a",
	}
	slots, err := client.SlotsFetch(ctx, signed(&rpc.SlotsFetchRequest{Details: details, DateFrom: day, DateTo: day, ForProposal: true}, as("tester")))
	if err != nil || len(slots.Msg.Slots) != 12 || slots.Msg.Slots[0].StartMinute != 510 {
		t.Fatalf("daytime options: %v, %v", slots, err)
	}
	for _, slot := range slots.Msg.Slots {
		if slot.StartMinute < 510 || slot.StartMinute+slot.DurationMinutes > 1335 {
			t.Fatalf("outside teaching day: %v", slot)
		}
	}
	details.Date, details.StartMinute = day, new(int32(0))
	change, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{Type: enums.ChangeType_CHANGE_TYPE_SLOT, SlotDetails: details, Reason: "Экзамен"}, as("tester")))
	if err != nil || change.Msg.Change != nil || !slices.ContainsFunc(change.Msg.Issues, func(issue *pb.Issue) bool {
		return issue.Type == enums.IssueType_ISSUE_TYPE_TIME
	}) {
		t.Fatalf("night proposal: %v, %v", change, err)
	}
}

func TestSlotChangeReview(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	token := rand.Text()
	client, _ := startScheduleServer(t, db, testDirectory{sharedTeaching: true}, token)
	as := func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
	catalog := baseTestCatalog()
	catalog.Subjects[0].DepartmentId = plannerDepartment
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	const day = "2026-12-07"
	details := &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_EXAM,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
		DurationMinutes: 90, RoomId: "a214", Equipment: []string{"Проектор"},
	}
	search := &rpc.SlotsFetchRequest{Details: details, DateFrom: day, DateTo: day, ForProposal: true}
	details.RoomId = models.RemoteRoomID
	if _, err := client.SlotsFetch(ctx, signed(search, as("tester"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("offered remote slots for an in-person request: %v", err)
	}
	details.RoomId = "a214"
	find := func() []*pb.Slot {
		t.Helper()
		result, err := client.SlotsFetch(ctx, signed(search, as("tester")))
		if err != nil || len(result.Msg.Slots) == 0 {
			t.Fatalf("find slots: %v, %v", result, err)
		}
		return result.Msg.Slots
	}
	public := func() []*pb.PublicEvent {
		t.Helper()
		result, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{
			Filter: &pb.ScheduleFilter{DateFrom: day, DateTo: day, Group: "301"},
		}, as("")))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg.Events
	}
	checkCalendar := func(slot *pb.Slot) {
		t.Helper()
		if events := public(); len(events) != 0 {
			t.Fatalf("preview or pending request published an event: %v", events)
		}
		if !slices.ContainsFunc(find(), func(available *pb.Slot) bool {
			return available.StartMinute == slot.StartMinute && available.Room.Id == slot.Room.Id
		}) {
			t.Fatal("preview or pending request reserved the slot")
		}
	}
	slot := find()[0]
	checkCalendar(slot)
	details.Date, details.StartMinute = slot.Date, new(slot.StartMinute)
	create := &rpc.ChangeCreateRequest{Type: enums.ChangeType_CHANGE_TYPE_SLOT, SlotDetails: details, Reason: "Экзамен для группы"}
	for _, user := range []string{"student", "teacher", "reviewer", "classroom-editor"} {
		if _, err := client.ChangeCreate(ctx, signed(create, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s could propose a slot: %v", user, err)
		}
	}
	submit := func() *pb.Change {
		t.Helper()
		result, err := client.ChangeCreate(ctx, signed(create, as("tester")))
		if err != nil || result.Msg.Change == nil {
			t.Fatalf("propose slot: %v, %v", result, err)
		}
		return result.Msg.Change
	}
	change := submit()
	if _, err := client.SubjectDelete(ctx, signed(&rpc.SubjectDeleteRequest{
		SubjectId: "subject", ExpectedName: catalog.Subjects[0].Name, ExpectedDepartmentId: plannerDepartment,
	}, as("admin"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("delete subject referenced by pending slot request: %v", err)
	}
	if change.Before != nil || change.After.Id != "" || change.After.Details.ExpectedAttendance != 20 || !slices.Equal(change.ReviewRoute, []enums.ChangeStage{
		enums.ChangeStage_CHANGE_STAGE_DEPARTMENT, enums.ChangeStage_CHANGE_STAGE_DEANERY, enums.ChangeStage_CHANGE_STAGE_SCHEDULING,
	}) {
		t.Fatalf("slot request snapshot: %v", change)
	}
	if _, err := client.ChangeCreate(ctx, signed(create, as("tester"))); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("duplicate slot request: %v", err)
	}
	decide := func(user string, step int32, approve bool, comment string) (*rpc.ChangeDecideResponse, error) {
		t.Helper()
		result, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{
			Id: change.Id, ReviewStep: step, Approve: approve, Decision: comment,
		}, as(user)))
		if err != nil {
			return nil, err
		}
		return result.Msg, nil
	}
	if _, err := decide("other-kafedra", 1, true, ""); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("out-of-scope reviewer: %v", err)
	}
	if _, err := decide("kafedra-reviewer", 1, false, " "); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accepted a rejection without a reason: %v", err)
	}
	const rejection = "В этот день запланирован зачёт"
	if result, err := decide("kafedra-reviewer", 1, false, " "+rejection+" "); err != nil ||
		result.GetChange().GetStatus() != enums.ChangeStatus_CHANGE_STATUS_REJECTED || result.Change.Reviews[0].Comment != rejection {
		t.Fatalf("reject slot request: %v, %v", result, err)
	}
	checkCalendar(slot)

	change = submit()
	checkCalendar(slot)
	if result, err := decide("kafedra-reviewer", 1, true, ""); err != nil ||
		result.GetChange().GetStage() != enums.ChangeStage_CHANGE_STAGE_DEANERY {
		t.Fatalf("forward to deanery: %v, %v", result, err)
	}
	checkCalendar(slot)
	booking := &pb.Booking{Id: "late-booking", RoomId: slot.Room.Id, Date: day,
		StartMinute: slot.StartMinute, DurationMinutes: slot.DurationMinutes, Title: "Бронь"}
	saveBooking := func(cancelled bool) {
		t.Helper()
		booking.Cancelled = cancelled
		if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Bookings: []*pb.Booking{booking}}}, as("admin"))); err != nil {
			t.Fatal(err)
		}
	}
	assertBlocked := func(user string, step int32) {
		t.Helper()
		result, err := decide(user, step, true, "")
		if err != nil || result.Change != nil || !slices.ContainsFunc(result.Issues, func(issue *pb.Issue) bool {
			return issue.Type == enums.IssueType_ISSUE_TYPE_BOOKING
		}) || len(public()) != 0 {
			t.Fatalf("late booking should stop step %d: %v, %v", step, result, err)
		}
	}
	saveBooking(false)
	assertBlocked("deanery-reviewer", 2)
	saveBooking(true)
	if result, err := decide("deanery-reviewer", 2, true, ""); err != nil ||
		result.GetChange().GetStage() != enums.ChangeStage_CHANGE_STAGE_SCHEDULING {
		t.Fatalf("forward to scheduling: %v, %v", result, err)
	}
	saveBooking(false)
	assertBlocked("reviewer", 3)
	if _, err := decide("reviewer", 3, false, ""); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accepted final rejection without a reason: %v", err)
	}
	saveBooking(true)
	result, err := decide("reviewer", 3, true, "")
	final := result.GetChange()
	if err != nil || final.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED || final.GetAfter().GetId() == "" || len(final.Reviews) != 3 {
		t.Fatalf("assign slot: %v, %v", result, err)
	}
	if _, err := decide("reviewer", 3, true, ""); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("repeat final approval: %v", err)
	}
	if events := public(); len(events) != 1 || events[0].Id != final.After.Id || events[0].StartMinute != slot.StartMinute {
		t.Fatalf("published slot: %v", events)
	}
	queue, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{}, as("tester")))
	if err != nil || len(queue.Msg.Changes) != 2 || queue.Msg.Changes[0].After.Id != final.After.Id || queue.Msg.Changes[1].Decision != rejection {
		t.Fatalf("author's queue: %v, %v", queue, err)
	}

	for _, kind := range []enums.ChangeType{enums.ChangeType_CHANGE_TYPE_INSTRUCTOR, enums.ChangeType_CHANGE_TYPE_CANCEL} {
		request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
			EventId: final.After.Id, Revision: final.After.Revision, Type: kind, Reason: "Изменение графика", InstructorId: "teacher-2",
		}, as(final.After.Details.InstructorId)))
		if err != nil || request.Msg.Change.GetStage() != enums.ChangeStage_CHANGE_STAGE_DEPARTMENT {
			t.Fatalf("teacher requested change %s: %v, %v", kind, request, err)
		}
		change = request.Msg.Change
		for i, user := range []string{"kafedra-reviewer", "deanery-reviewer", "reviewer"} {
			result, err = decide(user, int32(i+1), true, "")
			if err != nil || result.Change == nil {
				t.Fatalf("decision for change %s by %s: %v, %v", kind, user, result, err)
			}
		}
		final = result.Change
		if final.After.Revision != change.Before.Revision+1 || final.Status != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
			t.Fatalf("change was not applied: %v", final)
		}
	}
	if final.After.Status != enums.EventStatus_EVENT_STATUS_CANCELLED {
		t.Fatalf("cancellation was not applied: %v", final)
	}
}

func TestSchedulingOfficeSlotChangeReview(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	token := rand.Text()
	client, _ := startScheduleServer(t, db, testDirectory{sharedTeaching: true}, token)
	as := func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
	catalog := baseTestCatalog()
	catalog.Subjects[0].DepartmentId = plannerDepartment
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	const day = "2026-12-07"
	request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		Type: enums.ChangeType_CHANGE_TYPE_SLOT, Reason: "Экзамен для группы",
		SlotDetails: &pb.EventInput{
			TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_EXAM,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
			Date: day, StartMinute: new(int32(540)), DurationMinutes: 90, RoomId: "a214",
		},
	}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	change := request.Msg.Change
	if !slices.Equal(change.GetReviewRoute(), []enums.ChangeStage{
		enums.ChangeStage_CHANGE_STAGE_DEPARTMENT, enums.ChangeStage_CHANGE_STAGE_DEANERY,
	}) {
		t.Fatalf("scheduling office request route: %v", request.Msg)
	}
	decide := func(user string, step int32) (*rpc.ChangeDecideResponse, error) {
		result, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{
			Id: change.Id, ReviewStep: step, Approve: true,
		}, as(user)))
		if err != nil {
			return nil, err
		}
		return result.Msg, nil
	}
	if result, err := decide("kafedra-reviewer", 1); err != nil ||
		result.GetChange().GetStage() != enums.ChangeStage_CHANGE_STAGE_DEANERY ||
		result.GetChange().GetAfter().GetId() != "" {
		t.Fatalf("forward to deanery without publishing: %v, %v", result, err)
	}
	booking := &pb.Booking{Id: "office-late-booking", RoomId: "a214", Date: day,
		StartMinute: 540, DurationMinutes: 90, Title: "Бронь"}
	saveBooking := func() {
		t.Helper()
		if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Bookings: []*pb.Booking{booking}}}, as("admin"))); err != nil {
			t.Fatal(err)
		}
	}
	saveBooking()
	if result, err := decide("deanery-reviewer", 2); err != nil || result.GetChange() != nil ||
		!slices.ContainsFunc(result.GetIssues(), func(issue *pb.Issue) bool {
			return issue.Type == enums.IssueType_ISSUE_TYPE_BOOKING
		}) {
		t.Fatalf("late booking should stop publication: %v, %v", result, err)
	}
	booking.Cancelled = true
	saveBooking()
	result, err := decide("deanery-reviewer", 2)
	final := result.GetChange()
	if err != nil || final.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED ||
		final.GetAfter().GetId() == "" || len(final.Reviews) != 2 || final.Reviews[1].ReviewerId != "deanery-reviewer" {
		t.Fatalf("publish after the final deanery approval: %v, %v", result, err)
	}
	if _, err := decide("deanery-reviewer", 2); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("repeat final approval: %v", err)
	}
	public, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: day, DateTo: day, Group: "301"},
	}, as("")))
	if err != nil || len(public.Msg.Events) != 1 || public.Msg.Events[0].Id != final.After.Id {
		t.Fatalf("expected one published event: %v, %v", public, err)
	}
}
