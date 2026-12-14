package grpc_test

import (
	"testing"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestDirectMoveClosesForwardedChange(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	saved, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: item.TermId, SubjectId: item.SubjectId, Audiences: item.Audiences,
		Type: enums.EventType_EVENT_TYPE_CLASS, InstructorId: "teacher", RoomId: "a",
		Date: "2026-12-07", StartMinute: new(int32(540)), DurationMinutes: 45,
	}}, as("scheduler")))
	if err != nil || len(saved.Msg.Events) != 1 {
		t.Fatalf("save: %v, %v", saved, err)
	}
	draft := saved.Msg.Events[0]
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v, %v", pub, err)
	}
	event := pub.Msg.Events[0]
	request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		Type: enums.ChangeType_CHANGE_TYPE_MOVE, EventId: event.Id, Revision: event.Revision,
		Date: "2026-12-08", StartMinute: new(int32(540)), Reason: "Перенос",
	}, as("teacher")))
	if err != nil || request.Msg.Change == nil {
		t.Fatalf("transfer: %v, %v", request, err)
	}
	decision := &rpc.ChangeDecideRequest{Id: request.Msg.Change.Id, Approve: true, ReviewStep: request.Msg.Change.ReviewStep}
	forwarded, err := client.ChangeDecide(ctx, signed(decision, as("kafedra-reviewer")))
	if err != nil || forwarded.Msg.GetChange().GetStage() != enums.ChangeStage_CHANGE_STAGE_DEANERY {
		t.Fatalf("forward: %v, %v", forwarded, err)
	}
	decision.ReviewStep = forwarded.Msg.Change.ReviewStep
	checkQueue := func(want int) {
		t.Helper()
		queue, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{
			Status: new(enums.ChangeStatus_CHANGE_STATUS_PENDING),
		}, as("deanery-reviewer")))
		if err != nil || len(queue.Msg.Changes) != want {
			t.Fatalf("want %d pending requests: %v, %v", want, queue, err)
		}
	}
	move := &rpc.EventMoveRequest{EventId: event.Id, Revision: event.Revision - 1, RoomId: "a",
		Date: "2026-12-07", StartMinute: new(int32(660)), Reason: "Новое время"}
	if _, err := client.EventMove(ctx, signed(move, as("publisher"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale revision: %v", err)
	}
	checkQueue(1)
	move.Revision = event.Revision
	moved, err := client.EventMove(ctx, signed(move, as("publisher")))
	if err != nil || moved.Msg.GetEvent().GetRevision() != event.Revision+1 {
		t.Fatalf("direct move: %v, %v", moved, err)
	}
	checkQueue(0)
	if _, err := client.ChangeDecide(ctx, signed(decision, as("deanery-reviewer"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("late decision: %v", err)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: event.Id}, as("teacher")))
	if err != nil || len(history.Msg.Changes) != 1 {
		t.Fatalf("teacher history: %v, %v", history, err)
	}
	change := history.Msg.Changes[0]
	if change.Id != decision.Id || change.Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED || change.CanDecide ||
		change.ReviewerId != "schedula" || change.DecidedAt == "" || change.Decision == "" || len(change.Reviews) != 1 || !change.Reviews[0].Approve {
		t.Fatalf("missing closure or earlier review: %v", change)
	}
}

func TestCloseStalePublishedChangesMigration(t *testing.T) {
	ctx := t.Context()
	db := newWorkloadFixture(t).db
	migrations := testMigrations(t, db)
	if _, err := migrations.DownTo(ctx, 39); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO events
		(id, revision, status, term_id, subject_id, type, audiences, date, start_minute, duration_minutes, room_id, author_id, created_at, updated_at)
		SELECT id, 2, 2, 'term', 'subject', 1, '[{"Group":"301","Course":3}]', '2026-12-07', 540, 45, 'a214', 'scheduler', now(), now()
		FROM (VALUES ('moved'), ('current'), ('cycle'), ('day')) AS source(id)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO changes
		(id, event_id, event_revision, type, status, before, after, reason, author_id, submitted_at, cycle_events)
		SELECT id, event_id, revision, 1, status, '{}', '{}', 'Перенос', 'teacher', now(), days::jsonb
		FROM (VALUES ('moved', 'moved', 1, 1, '[]'), ('current', 'current', 2, 1, '[]'),
			('approved', 'moved', 1, 2, '[]'), ('cycle', 'cycle', 2, 1, '[{"ID":"day","Revision":2}]'),
			('day', 'day', 2, 1, '[{"ID":"day","Revision":3}]')) AS source(id, event_id, revision, status, days)`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	store := storage.New(db)
	for id, status := range map[string]enums.ChangeStatus{
		"moved":    enums.ChangeStatus_CHANGE_STATUS_REJECTED,
		"cycle":    enums.ChangeStatus_CHANGE_STATUS_REJECTED,
		"current":  enums.ChangeStatus_CHANGE_STATUS_PENDING,
		"day":      enums.ChangeStatus_CHANGE_STATUS_PENDING,
		"approved": enums.ChangeStatus_CHANGE_STATUS_APPROVED,
	} {
		change, err := store.Change(ctx, id)
		if err != nil || change.Status != status {
			t.Fatalf("change %s: %v, %v", id, change, err)
		}
	}
}
