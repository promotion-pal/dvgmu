package grpc

import (
	"context"
	"log/slog"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
)

func TestDisputeReturnPath(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := models.Direction{Code: "repair", Name: "Ремонт"}
	must(db.Create(&dir).Error)
	entry := models.Service{DirectionID: dir.ID, Code: "repair", Name: "Ремонт"}
	must(db.Create(&entry).Error)
	status := func(code string, terminal bool) int64 {
		s := models.Status{Code: code, Name: code, Terminal: terminal}
		must(db.Create(&s).Error)
		return s.ID
	}
	initial, working, rework, done := status("new", false), status("working", false), status("rework", false), status("done", true)
	settings := NewServiceSettingsController(service.NewServiceSettingsService(storage.NewServiceSettingsStorage(db), nil),
		func(context.Context, http.Header) error { return nil }, nil, slog.Default())
	start := func(transition *api.StartTaskTransition) error {
		_, err := settings.UpdateStartTaskTransition(ctx, connect.NewRequest(&api.UpdateStartTaskTransitionRequest{ServiceId: entry.ID, Transition: transition}))
		return err
	}
	complete := func(transition *api.CompleteTaskTransition) error {
		_, err := settings.UpdateCompleteTaskTransition(ctx, connect.NewRequest(&api.UpdateCompleteTaskTransitionRequest{ServiceId: entry.ID, Transition: transition}))
		return err
	}
	dispute := func(id int64) error {
		_, err := settings.UpdateResultDisputeSettings(ctx, connect.NewRequest(&api.UpdateResultDisputeSettingsRequest{
			ServiceId: entry.ID, Settings: &api.ResultDisputeSettings{ReturnStatusId: id, DisputeTimeoutMinutes: 1440},
		}))
		return err
	}
	reject := func(err error) {
		t.Helper()
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("accepted unreachable return status: %v", err)
		}
	}
	must(start(&api.StartTaskTransition{FromStatusId: initial, ToStatusId: working}))
	must(complete(&api.CompleteTaskTransition{FromStatusId: working, ToStatusId: done}))
	reject(dispute(rework))
	must(dispute(initial))
	reject(start(nil))
	reject(start(&api.StartTaskTransition{FromStatusId: initial, ToStatusId: rework}))
	reject(complete(nil))
	reject(complete(&api.CompleteTaskTransition{FromStatusId: rework, ToStatusId: done}))
	must(dispute(working))
	must(start(nil))

	author, executor := uuid.NewString(), uuid.NewString()
	must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionExecutor, UserUUID: executor}).Error)
	task := models.Task{Number: uuid.NewString(), Title: entry.Name, ServiceID: &entry.ID, DirectionID: &dir.ID, AuthorID: author, AssigneeUUID: &executor, StatusID: &working}
	must(db.Create(&task).Error)
	store := storage.NewTaskStorage(db)
	first, err := store.Complete(ctx, task.UUID, executor, task.Version, "Готово")
	must(err)
	returned, err := store.DisputeResult(ctx, author, task.UUID, first.Version, "Нужна доработка")
	must(err)
	assigned, err := store.GetAssigned(ctx, executor, task.UUID)
	must(err)
	if !assigned.CanComplete || assigned.StatusID != working || assigned.CompletedAt != nil {
		t.Fatal("returned task cannot be completed", assigned)
	}
	last, err := store.Complete(ctx, task.UUID, executor, returned.Version, "Исправлено")
	must(err)
	if last.CompletedAt == nil || *last.StatusID != done {
		t.Fatal("task was not completed after dispute", last)
	}
}
