package grpc_test

import (
	"testing"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestCloseRemovedEventChangesMigration(t *testing.T) {
	ctx := t.Context()
	db := newWorkloadFixture(t).db
	migrations := testMigrations(t, db)
	if _, err := migrations.DownTo(ctx, 38); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO events
		(id, revision, status, term_id, subject_id, type, audiences, date, start_minute, duration_minutes, room_id, author_id, created_at, updated_at, deleted_at)
		SELECT id, 1, status, 'term', 'subject', 1, '[{"Group":"301","Course":3}]', '2026-12-07', 540, 45, 'a214', 'scheduler', now(), now(), deleted_at
		FROM (VALUES ('draft', 1, NULL), ('published', 2, NULL), ('removed', 1, now()), ('cancelled', 3, NULL)) AS source(id, status, deleted_at)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO changes
		(id, event_id, event_revision, type, status, before, after, reason, author_id, submitted_at)
		SELECT id, event_id, 1, type, status, '{}', '{}', 'Перенос', 'teacher', now()
		FROM (VALUES ('draft', 'draft', 1, 1), ('published', 'published', 1, 1), ('removed', 'removed', 1, 1),
			('cancelled', 'cancelled', 1, 1), ('approved', 'cancelled', 4, 2), ('slot', NULL, 6, 1)) AS source(id, event_id, type, status)`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	store := storage.New(db)
	for _, id := range []string{"removed", "cancelled", "draft", "published", "slot", "approved"} {
		change, err := store.Change(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if id == "removed" || id == "cancelled" {
			if change.Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED || change.ReviewerID != "schedula" || change.DecidedAt == nil || change.Decision == "" {
				t.Fatalf("orphaned request %s not closed: %v", id, change)
			}
			continue
		}
		expected := enums.ChangeStatus_CHANGE_STATUS_PENDING
		if id == "approved" {
			expected = enums.ChangeStatus_CHANGE_STATUS_APPROVED
		}
		if change.Status != expected || change.ReviewerID != "" || change.DecidedAt != nil || change.Decision != "" {
			t.Fatalf("unrelated change %s was modified: %v", id, change)
		}
	}
}

func TestCancelClosesPendingTransfer(t *testing.T) {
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
	cancel := &rpc.EventCancelRequest{EventId: event.Id, Revision: event.Revision, Reason: "Пара отменена"}
	for range 2 {
		if _, err := client.EventCancel(ctx, signed(cancel, as("publisher"))); err != nil {
			t.Fatal(err)
		}
	}
	queue, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{Status: new(enums.ChangeStatus_CHANGE_STATUS_PENDING)}, as("deanery-reviewer")))
	if err != nil || len(queue.Msg.Changes) != 0 {
		t.Fatalf("cancelled lesson left in pending queue: %v, %v", queue, err)
	}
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

func TestUnplaceClosesOnlyRemovedDraftTransfers(t *testing.T) {
	for _, mode := range []string{"single", "series", "grid"} {
		t.Run(mode, func(t *testing.T) {
			ctx := t.Context()
			client, as, item := plannerFixture(t)
			placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
				Day: &rpc.WorkloadDay{
					WorkloadId: item.Id, Revision: item.Revision, DepartmentId: plannerDepartment, Date: item.DateFrom,
					Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_EVEN},
				},
				StartMinute: 510, SelectedDates: []string{"2026-12-07", "2026-12-21"}, RequestId: "12345678-1000-4000-8000-000000000003",
			}, as("scheduler")))
			if err != nil || len(placed.Msg.EventIds) != 2 {
				t.Fatalf("place: %v, %v", placed, err)
			}
			for i, id := range placed.Msg.EventIds {
				request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
					Type: enums.ChangeType_CHANGE_TYPE_MOVE, RequestingDepartmentId: plannerDepartment,
					EventId: id, Revision: 1, Date: []string{"2026-12-08", "2026-12-22"}[i], StartMinute: new(int32(620)), Reason: "Перенос",
				}, as("head")))
				if err != nil || request.Msg.Change == nil {
					t.Fatalf("request: %v, %v", request, err)
				}
			}
			first := placed.Msg.EventIds[0]
			if mode == "grid" {
				_, err = client.GroupWeekUnplace(ctx, signed(&rpc.GroupWeekUnplaceRequest{EventId: first, Revision: 1}, as("scheduler")))
			} else {
				_, err = client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: first, Revision: 1, Series: mode == "series"}, as("scheduler")))
			}
			if err != nil {
				t.Fatal(err)
			}
			outgoing, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{RequestingDepartmentId: new(int32(plannerDepartment))}, as("head")))
			if err != nil || len(outgoing.Msg.Changes) != 2 {
				t.Fatalf("department history: %v, %v", outgoing, err)
			}
			for _, change := range outgoing.Msg.Changes {
				if mode == "single" && change.Before.Id != first {
					if change.Status != enums.ChangeStatus_CHANGE_STATUS_PENDING {
						t.Fatalf("unrelated request closed: %v", change)
					}
				} else if change.Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED || change.ReviewerId != "schedula" ||
					change.DecidedAt == "" || change.Decision == "" || change.CanDecide {
					t.Fatalf("removed draft request not archived: %v", change)
				}
			}
			pending, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{
				RequestingDepartmentId: new(int32(0)), Status: new(enums.ChangeStatus_CHANGE_STATUS_PENDING),
			}, as("reviewer")))
			if err != nil || mode == "single" && len(pending.Msg.Changes) != 1 || mode != "single" && len(pending.Msg.Changes) != 0 {
				t.Fatalf("office pending queue: %v, %v", pending, err)
			}
		})
	}
}
