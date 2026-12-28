package grpc

import (
	"context"
	"dvgmu/tasks/internal/access"
	"errors"
	"gorm.io/gorm"
	"log/slog"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	mdmenum "fesmu/contract/mdm/enum"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestServiceAccess(t *testing.T) {
	db := taskAccessDB(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	ctx := t.Context()
	student, staff, registrar := uuid.NewString(), uuid.NewString(), uuid.NewString()
	resolver, authorize := testTaskAuth(t, accessProfiles{roles: map[string][]mdmenum.UserRole{
		student: {mdmenum.UserRole_USER_ROLE_STUDENT}, staff: {mdmenum.UserRole_USER_ROLE_EMPLOYEE}, registrar: {mdmenum.UserRole_USER_ROLE_STUDENT},
	}})
	store := storage.NewTaskStorage(db)
	controller := NewTaskController(service.NewTaskService(store, time.UTC, nil), resolver, slog.Default())
	dir := models.Direction{Code: "support", Name: "Support"}
	must(db.Create(&dir).Error)
	entry := models.Service{DirectionID: dir.ID, Code: "help", Name: "Help", ApplicantRole: "staff"}
	must(db.Create(&entry).Error)
	must(db.Exec(`INSERT INTO service_settings(service_id,initial_status_id,default_priority_id)
 SELECT ?, s.id,p.id FROM statuses s CROSS JOIN priorities p
 WHERE s.code='certificate-new' AND p.code='certificate-standard'`, entry.ID).Error)
	grant := func(actor string, role models.DirectionAccessRole) {
		must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: role, UserUUID: actor}).Error)
	}
	grant(registrar, models.DirectionRegistrar)
	catalog := storage.NewServiceStorage(db)
	for actor, want := range map[string]int{student: 0, staff: 1, registrar: 1} {
		c := access.WithApplicant(ctx, access.Applicant{ID: actor, IsStaff: actor == staff, IsStudent: actor != staff})
		list, err := catalog.ListRequestServices(c, "", entry.ID-1, 10)
		must(err)
		if len(list) != want {
			t.Fatalf("catalog: got %d want %d", len(list), want)
		}
		_, formErr := storage.NewServiceFormStorage(db).Get(c, entry.ID)
		if want == 1 {
			must(formErr)
		}
		if want == 0 {
			if !errors.Is(formErr, gorm.ErrRecordNotFound) {
				t.Fatalf("hidden form: %v", formErr)
			}
			if _, err := catalog.Get(c, entry.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
				t.Fatalf("hidden service: %v", err)
			}
		}
	}
	must(db.Exec("INSERT INTO queues(code,name) VALUES ('source','Source'),('valid','Valid'),('off','Off'),('outside','Outside')").Error)
 must(db.Exec("UPDATE queues SET direction_id=? WHERE direction_id IS NULL",dir.ID).Error)
	routes := models.ServiceRoutes{ServiceID: entry.ID, Version: 1, Rules: []models.ServiceRouteRule{
		{QueueID: "source", Active: true}, {ApplicantDepartmentID: "hr", QueueID: "valid", Active: true}, {ApplicantDepartmentID: "it", QueueID: "off"},
	}}
	must(db.Create(&routes).Error)
	input := func() *api.CreateTaskRequest {
		return &api.CreateTaskRequest{ServiceId: entry.ID, Title: "Help", IdempotencyKey: uuid.NewString()}
	}
	for _, actor := range []string{student, registrar} {
		req := connect.NewRequest(input())
		authorize(req.Header(), actor)
		if _, err := controller.CreateTask(ctx, req); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("self: %v", err)
		}
	}
	for _, author := range []string{student, staff} {
		req := connect.NewRequest(&api.RegisterTaskForApplicantRequest{Task: input(), ApplicantUuid: author, Channel: "phone", ReceivedAt: timestamppb.New(time.Now().Add(-time.Minute))})
		authorize(req.Header(), registrar)
		_, err := controller.RegisterTaskForApplicant(ctx, req)
		if author == staff {
			must(err)
		} else if connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("registration: %v", err)
		}
	}
	req := connect.NewRequest(input())
	authorize(req.Header(), staff)
	res, err := controller.CreateTask(ctx, req)
	must(err)
	id := res.Msg.Task.Uuid
	viewer, blind, dispatcher, executor := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	grant(blind, models.DirectionAssigner)
	grant(dispatcher, models.DirectionAssigner)
	grant(executor, models.DirectionExecutor)
	for _, actor := range []string{viewer, dispatcher} {
		must(db.Create(&models.QueueViewAccess{QueueCode: "source", UserUUID: actor}).Error)
	}
	must(db.Exec(`UPDATE tasks SET extra_fields='{"file":[{"name":"private.pdf","content":"YWJj"}]}' WHERE uuid=?`, id).Error)
	card, err := store.GetInQueue(ctx, viewer, "source", id)
	must(err)
	if !strings.Contains(card.ExtraFields, "private.pdf") {
		t.Fatal("missing attachment")
	}
	if other, err := store.GetMine(ctx, blind, id); err == nil || other.ExtraFields != "" {
		t.Fatal("private attachment exposed")
	}
	if _, err := store.GetInQueue(ctx, blind, "source", id); err == nil {
		t.Fatal("card exposed")
	}
	if _, err := store.GetQueueTaskHistory(ctx, blind, "source", id, 0, 10); err == nil {
		t.Fatal("history exposed")
	}
	assign := func(actor, target string) error {
		_, err := store.Assign(ctx, id, actor, target, 1, false, "", func(context.Context, string) error { return nil })
		return err
	}
	for _, actor := range []string{viewer, blind} {
		if _, err := store.ListAssignmentRoster(ctx, id, actor, "", 10); err == nil {
			t.Fatal("roster exposed")
		}
		if assign(actor, executor) == nil {
			t.Fatal("unauthorized assignment")
		}
		if _, err := store.Transfer(ctx, id, actor, "valid", "reason", 1); err == nil {
			t.Fatal("unauthorized transfer")
		}
	}
	if assign(dispatcher, viewer) == nil {
		t.Fatal("ineligible executor")
	}
	targets, err := store.ListTransferTargets(ctx, id, dispatcher, "", 10)
	must(err)
	if len(targets) != 1 || targets[0].Code != "valid" {
		t.Fatalf("targets %v", targets)
	}
	routes.Rules[1].Active = false
	must(db.Save(&routes).Error)
	for _, target := range []string{"valid", "off", "outside"} {
		if _, err := store.Transfer(ctx, id, dispatcher, target, "reason", 1); !errors.Is(err, storage.ErrTransferQueueUnavailable) {
			t.Fatalf("transfer to %s: %v", target, err)
		}
	}
	routes.Rules[1].Active = true
	must(db.Save(&routes).Error)
	must(assign(dispatcher, executor))
	_, err = store.GetAssigned(ctx, executor, id)
	must(err)
	_, err = store.Transfer(ctx, id, dispatcher, "valid", "reason", 2)
	must(err)
	if _, err := store.GetAssigned(ctx, executor, id); err == nil {
		t.Fatal("previous executor retains access")
	}
	if _, err := store.GetInQueue(ctx, viewer, "source", id); err == nil {
		t.Fatal("previous queue retains access")
	}
}
