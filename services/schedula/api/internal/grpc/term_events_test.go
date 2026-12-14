package grpc_test

import (
	"testing"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/storage"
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
}
