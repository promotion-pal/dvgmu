package grpc_test

import (
	"slices"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestDenseTermEvents(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	admin := client.as("admin")
	if _, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{
		Faculty: &rpc.Faculty{Id: "medicine", Name: "Лечебный факультет"},
	}, admin)); err != nil {
		t.Fatal(err)
	}
	if err := client.db.Exec(`
		INSERT INTO events (id, revision, status, term_id, subject_id, type, audiences, date, author_id, created_at, updated_at)
		SELECT 'event-' || n, 1, 1, 'term', 'subject', 1,
			CASE WHEN n = 65536 THEN '[{"Group":"301","Subgroup":"1","Course":3}]'::jsonb
			     ELSE '[{"Group":"402","Course":4}]'::jsonb END,
			CASE WHEN n = 65536 THEN DATE '2026-09-01' ELSE DATE '2026-09-02' END,
			'admin', now(), now()
		FROM generate_series(1, 65536) AS n`).Error; err != nil {
		t.Fatal(err)
	}
	if err := client.db.Exec("INSERT INTO event_rooms (event_id, room_id, seats) VALUES ('event-65536', 'a214', 10)").Error; err != nil {
		t.Fatal(err)
	}

	store := storage.New(client.db)
	term, err := store.Term(ctx, "term")
	if err != nil {
		t.Fatal(err)
	}
	events, err := store.TermEvents(ctx, term)
	if err != nil || len(events) != 65536 {
		t.Fatalf("term events: %d, %v", len(events), err)
	}
	first := events[0]
	if first.ID != "event-65536" || len(first.Allocations) != 1 || first.Allocations[0].Room.Site.ID != "main" || first.Allocations[0].Seats != 10 {
		t.Fatalf("first event with allocation: %+v", first)
	}

	filter := &pb.ScheduleFilter{DateFrom: "2026-09-01", DateTo: "2026-09-02", Audiences: []*pb.Audience{{Group: "301"}}}
	request := &rpc.ScheduleFetchRequest{Filter: filter, IncludeDrafts: true, TransfersInRange: true}
	for _, options := range []bool{false, true} {
		request.IncludeGroupOptions = options
		view, err := client.ScheduleFetch(ctx, signed(request, admin))
		if err != nil {
			t.Fatal(err)
		}
		if len(view.Msg.Events) != 1 || view.Msg.Events[0].Id != first.ID || len(view.Msg.Events[0].RoomAllocations) != 1 ||
			view.Msg.Events[0].RoomAllocations[0].Room.Site.Id != "main" {
			t.Fatalf("filtered calendar with options=%t: %d events, missing lesson or allocation", options, len(view.Msg.Events))
		}
		if options && !slices.Equal(view.Msg.GroupOptions, []string{"301", "402"}) {
			t.Fatalf("groups before filtering: %v", view.Msg.GroupOptions)
		}
	}
	const start, end = "2026-09-01", "2027-01-31"
	plan := &rpc.CoursePlan{Id: "plan", TermId: "term", FacultyId: "medicine", Course: 3,
		DateFrom: start, DateTo: end, Groups: []string{"301"},
		Calendar: []*rpc.CoursePeriod{{Type: enums.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: start, DateTo: end}},
		Disciplines: []*rpc.CourseDiscipline{{Id: "lecture", SubjectId: "subject", InstructorId: "teacher",
			Type: enums.EventType_EVENT_TYPE_LECTURE, PlannedHours: 4, HoursPerClass: 2}},
	}
	relevant, err := store.PlanCalendarEvents(ctx, term, plan.Groups)
	if err != nil || len(relevant) != 1 || relevant[0].Date == nil || len(relevant[0].Audiences) != 1 || relevant[0].Audiences[0].Subgroup != "1" {
		t.Fatalf("plan events: %d, %v", len(relevant), err)
	}
	req := &rpc.CoursePlanSaveRequest{Plan: plan}
	if _, err := client.CoursePlanPreview(ctx, signed(req, admin)); err != nil {
		t.Fatal(err)
	}
	saved, err := client.CoursePlanSave(ctx, signed(req, admin))
	if err != nil {
		t.Fatal(err)
	}
	req.Plan = saved.Msg.Plan
	req.Plan.Calendar[0].Type = enums.PeriodType_PERIOD_TYPE_HOLIDAYS
	if _, err := client.CoursePlanPreview(ctx, signed(req, admin)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("expected a calendar conflict for subgroup 301/1: %v", err)
	}

	items, err := store.Workload(ctx, term.ID)
	if err != nil || len(items) != 1 {
		t.Fatalf("expected one workload: %d, %v", len(items), err)
	}
	placement := models.WorkloadPlacement{EventID: first.ID, WorkloadID: items[0].ID, Hours: 2, RequestHash: []byte("dense")}
	if err := store.InsertPlacements(ctx, []models.WorkloadPlacement{placement}, items); err != nil {
		t.Fatal(err)
	}
	filter.Audiences = nil
	request.CompactCalendar = true
	view, err := client.ScheduleFetch(ctx, signed(request, admin))
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Msg.Events) != 65536 || !slices.Equal(view.Msg.WorkloadDraftIds, []string{first.ID}) {
		t.Fatalf("dense calendar: %d events, linked drafts %v", len(view.Msg.Events), view.Msg.WorkloadDraftIds)
	}
}
