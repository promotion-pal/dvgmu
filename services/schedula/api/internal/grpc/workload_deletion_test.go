package grpc_test

import (
	"slices"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestDeleteCoursePlan(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	admin, office := client.as("admin"), client.as("scheduler")
	if _, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{
		Faculty: &rpc.Faculty{Id: "medicine", Name: "Лечебный факультет"},
	}, admin)); err != nil {
		t.Fatal(err)
	}
	const first, last = "2026-09-01", "2027-01-31"
	const firstClass, secondClass = "2027-01-04", "2027-01-11"
	const classes = enums.PeriodType_PERIOD_TYPE_CLASSES
	room := baseTestCatalog().Rooms[0]
	room.Capacity = 40
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Rooms: []*pb.Room{room},
		Periods: []*pb.AcademicPeriod{{Id: "manual-period", TermId: "term", DateFrom: first, DateTo: last,
			Type: classes, Audience: &pb.Audience{Group: "402", Course: 4}}},
	}}, admin)); err != nil {
		t.Fatal(err)
	}
	plan := &rpc.CoursePlan{Id: "plan", TermId: "term", FacultyId: "medicine", Course: 3,
		DateFrom: first, DateTo: last, Groups: []string{"301", "302"},
		Calendar: []*rpc.CoursePeriod{{Type: classes, DateFrom: first, DateTo: last}},
		Disciplines: []*rpc.CourseDiscipline{{Id: "lecture", SubjectId: "subject", InstructorId: "teacher",
			Type: enums.EventType_EVENT_TYPE_LECTURE, PlannedHours: 4, HoursPerClass: 2}},
	}
	saved, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin))
	if err != nil {
		t.Fatal(err)
	}
	manual, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", InstructorId: "teacher", Type: enums.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "402", Course: 4}}, PlannedHours: 4, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	loads, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, office))
	if err != nil || len(loads.Msg.Items) != 3 {
		t.Fatalf("plan and manual workload: %v, %v", loads, err)
	}
	i := slices.IndexFunc(loads.Msg.Items, func(item *rpc.WorkloadItem) bool {
		return item.CoursePlanId == plan.Id && item.GetAudiences()[0].Group == "301"
	})
	if i < 0 {
		t.Fatalf("missing inherited workload: %v", loads.Msg.Items)
	}
	inherited := loads.Msg.Items[i]
	if _, err := client.WorkloadDelete(ctx, signed(&rpc.WorkloadDeleteRequest{
		ItemId: inherited.Id, Revision: inherited.Revision,
	}, admin)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("allowed direct deletion of inherited workload: %v", err)
	}
	survivor := manual.Msg.Item
	shared := &rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{WorkloadId: survivor.Id, Revision: survivor.Revision, Date: firstClass,
			AdditionalWorkloads: []*rpc.WorkloadRef{{Id: inherited.Id, Revision: inherited.Revision}}},
		RoomId: room.Id, StartMinute: 540, RequestId: "415b1034-92ea-40c9-b20c-c1f2a3956c96",
	}
	placed, err := client.WorkloadPlace(ctx, signed(shared, office))
	if err != nil {
		t.Fatal(err)
	}
	independent, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day:    &rpc.WorkloadDay{WorkloadId: survivor.Id, Revision: survivor.Revision, Date: secondClass},
		RoomId: room.Id, StartMinute: 540, RequestId: "515b1034-92ea-40c9-b20c-c1f2a3956c96",
	}, office))
	if err != nil {
		t.Fatal(err)
	}
	remove := &rpc.CoursePlanDeleteRequest{PlanId: plan.Id, Revision: saved.Msg.Plan.Revision}
	if _, err := client.CoursePlanDelete(ctx, signed(remove, office)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("allowed plan deletion without catalog permissions: %v", err)
	}
	remove.Revision++
	if _, err := client.CoursePlanDelete(ctx, signed(remove, admin)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("allowed a stale plan revision: %v", err)
	}
	remove.Revision--
	for range 2 {
		if _, err := client.CoursePlanDelete(ctx, signed(remove, admin)); err != nil {
			t.Fatal(err)
		}
	}
	plans, err := client.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: "term"}, admin))
	if err != nil || len(plans.Msg.Plans) != 0 || len(plans.Msg.Faculties) != 1 {
		t.Fatalf("plan should disappear and its faculty should remain: %v, %v", plans, err)
	}
	var periods []models.AcademicPeriod
	if err := client.db.WithContext(ctx).Find(&periods).Error; err != nil || len(periods) != 1 || periods[0].ID != "manual-period" {
		t.Fatalf("expected only the independently saved period: %v, %v", periods, err)
	}
	loads, err = client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, office))
	if err != nil || len(loads.Msg.Items) != 1 || loads.Msg.Items[0].Id != survivor.Id || loads.Msg.Items[0].DraftHours != 2 {
		t.Fatalf("shared lecture should return hours to the surviving workload: %v, %v", loads, err)
	}
	if retry, err := client.WorkloadPlace(ctx, signed(shared, office)); err != nil || retry.Msg.EventId != placed.Msg.EventId {
		t.Fatalf("placement retry changed the historical request: %v, %v", retry, err)
	}
	calendar, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: firstClass, DateTo: secondClass}, IncludeDrafts: true,
	}, office))
	if err != nil || len(calendar.Msg.Events) != 1 || calendar.Msg.Events[0].Id != independent.Msg.EventId {
		t.Fatalf("only the independent lecture should remain: %v, %v", calendar, err)
	}
	plan.Id = "replacement-plan"
	if _, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin)); err != nil {
		t.Fatalf("creating a new plan for the same faculty and course: %v", err)
	}
}

func TestDeleteWorkloadWithPublishedAndDraftLessons(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	admin, office := client.as("admin"), client.as("scheduler")
	const firstClass, secondClass = "2027-01-04", "2027-01-11"
	saved, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
		Id: "715b1034-92ea-40c9-b20c-c1f2a3956c96", TermId: "term", SubjectId: "subject", InstructorId: "teacher",
		Type: enums.EventType_EVENT_TYPE_LECTURE, Audiences: []*pb.Audience{{Group: "301", Course: 3}},
		PlannedHours: 4, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	item := saved.Msg.Item
	placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: firstClass,
			Repeat: &rpc.WorkloadRepeat{DateTo: secondClass, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}},
		RoomId: "a214", StartMinute: 540, RequestId: "615b1034-92ea-40c9-b20c-c1f2a3956c96",
		SelectedDates: []string{firstClass, secondClass},
	}, office))
	if err != nil || len(placed.Msg.EventIds) != 2 {
		t.Fatalf("place draft series: %v, %v", placed, err)
	}
	eventID := placed.Msg.EventIds[0]
	publication, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: eventID, Revision: 1}, admin))
	if err != nil || len(publication.Msg.Events) != 1 {
		t.Fatalf("publish one date: %v, %v", publication, err)
	}
	pending, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: eventID, Revision: publication.Msg.Events[0].Revision, Type: enums.ChangeType_CHANGE_TYPE_CANCEL,
		Reason: "Нужно отменить занятие",
	}, client.as("teacher")))
	if err != nil || pending.Msg.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_PENDING {
		t.Fatalf("expected a pending cancellation request: %v, %v", pending, err)
	}
	remove := &rpc.WorkloadDeleteRequest{ItemId: item.Id, Revision: item.Revision + 1}
	if _, err := client.WorkloadDelete(ctx, signed(remove, admin)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("allowed a stale workload revision: %v", err)
	}
	remove.Revision--
	if _, err := client.WorkloadDelete(ctx, signed(remove, office)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("removed published lessons without publication permissions: %v", err)
	}
	loads, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId}, office))
	if err != nil || len(loads.Msg.Items) != 1 || loads.Msg.Items[0].DraftHours != 2 || loads.Msg.Items[0].PublishedHours != 2 {
		t.Fatalf("denial changed workload or lessons: %v, %v", loads, err)
	}
	for range 2 {
		if _, err := client.WorkloadDelete(ctx, signed(remove, admin)); err != nil {
			t.Fatal(err)
		}
	}
	loads, err = client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId}, office))
	if err != nil || len(loads.Msg.Items) != 0 {
		t.Fatalf("removed workload remains in registry: %v, %v", loads, err)
	}
	calendar, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: firstClass, DateTo: secondClass}, IncludeDrafts: true,
	}, office))
	if err != nil || len(calendar.Msg.Events) != 1 || calendar.Msg.Events[0].Id != eventID ||
		calendar.Msg.Events[0].Status != enums.EventStatus_EVENT_STATUS_CANCELLED {
		t.Fatalf("draft should disappear and publication should be marked cancelled: %v, %v", calendar, err)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: eventID}, admin))
	if err != nil || len(history.Msg.Changes) != 1 {
		t.Fatalf("expected a single cancellation in office history: %v, %v", history, err)
	}
	change := history.Msg.Changes[0]
	if change.Type != enums.ChangeType_CHANGE_TYPE_CANCEL || change.Status != enums.ChangeStatus_CHANGE_STATUS_APPROVED ||
		change.AuthorId != "admin" || change.After.GetStatus() != enums.EventStatus_EVENT_STATUS_CANCELLED {
		t.Fatalf("missing cancellation audit entry: %v", change)
	}
	history, err = client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: eventID}, client.as("teacher")))
	if err != nil || len(history.Msg.Changes) != 1 || history.Msg.Changes[0].Id != pending.Msg.Change.Id ||
		history.Msg.Changes[0].Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED {
		t.Fatalf("the author should see the pending request as rejected: %v, %v", history, err)
	}
	eventLoad, err := client.EventWorkloadFetch(ctx, signed(&rpc.EventWorkloadFetchRequest{EventId: eventID}, office))
	if err != nil || eventLoad.Msg.Workload.GetPlacementHours() != 2 || len(eventLoad.Msg.Workload.GetItems()) != 0 || eventLoad.Msg.Workload.GetItem() != nil {
		t.Fatalf("expected historical hours without a balance for the removed workload: %v, %v", eventLoad, err)
	}
	removed := &rpc.EventWorkloadFetchRequest{EventId: placed.Msg.EventIds[1]}
	if _, err := client.EventWorkloadFetch(ctx, signed(removed, office)); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("lookup of removed draft: %v", err)
	}
	if _, err := client.EventWorkloadFetch(ctx, signed(removed, client.as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student lookup of removed draft: %v", err)
	}
	if _, err := client.EventWorkloadFetch(ctx, signed(&rpc.EventWorkloadFetchRequest{EventId: "bad"}, office)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid event id: %v", err)
	}
}

func TestDeleteWorkloadOfSharedCycle(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	office := client.as("scheduler")
	load := func(group string, course int32) *rpc.WorkloadItem {
		t.Helper()
		res, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_CYCLE,
			Audiences: []*pb.Audience{{Group: group, Course: course}}, PlannedHours: 8, HoursPerClass: 4,
		})
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Item
	}
	first, second := load("301", 3), load("402", 4)
	const firstDay, lastDay = "2027-01-04", "2027-01-05"
	plan := &rpc.CyclePlanRequest{TermId: "term",
		Workload: []*rpc.WorkloadRef{{Id: first.Id, Revision: first.Revision}, {Id: second.Id, Revision: second.Revision}},
		Schedule: &rpc.CycleSchedule{Date: firstDay, StartMinute: 540, HoursPerDay: 4},
	}
	if _, err := client.CyclePlan(ctx, signed(plan, office)); err != nil {
		t.Fatal(err)
	}
	before, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term"}, office))
	if err != nil || len(before.Msg.Cycles) != 1 || len(before.Msg.Cycles[0].Days) != 2 || len(before.Msg.Cycles[0].Workloads) != 2 {
		t.Fatalf("place a two-day cycle for both groups: %v, %v", before, err)
	}
	if _, err := client.WorkloadDelete(ctx, signed(&rpc.WorkloadDeleteRequest{ItemId: second.Id, Revision: second.Revision}, office)); err != nil {
		t.Fatal(err)
	}
	after, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term"}, office))
	if err != nil || len(after.Msg.Cycles) != 0 || len(after.Msg.Workload) != 1 || after.Msg.Workload[0].Id != first.Id || after.Msg.Workload[0].DraftHours != 0 {
		t.Fatalf("shared cycle remained or did not return its hours: %v, %v", after, err)
	}
	calendar, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: firstDay, DateTo: lastDay}, IncludeDrafts: true,
	}, office))
	if err != nil || len(calendar.Msg.Events) != 0 {
		t.Fatalf("shared cycle days remained in calendar: %v, %v", calendar, err)
	}
	plan.Workload = plan.Workload[:1]
	if _, err := client.CyclePlan(ctx, signed(plan, office)); err != nil {
		t.Fatalf("remaining group could not place a replacement cycle on the released dates: %v", err)
	}
}
