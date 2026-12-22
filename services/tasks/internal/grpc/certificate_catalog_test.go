package grpc

import (
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	mdmenum "fesmu/contract/mdm/enum"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestCertificateOrdersRequireJournal(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	student, registrar := uuid.NewString(), uuid.NewString()
	resolver, authorize := testTaskAuth(t, accessProfiles{roles: map[string][]mdmenum.UserRole{
		student: {mdmenum.UserRole_USER_ROLE_STUDENT}, registrar: {mdmenum.UserRole_USER_ROLE_STAFF},
	}})
	tasks := service.NewTaskService(storage.NewTaskStorage(db), time.UTC, nil)
	controller := NewTaskController(tasks, resolver, slog.Default())
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	admin := access.WithApplicant(ctx, access.Applicant{ID: uuid.NewString(), IsAdmin: true})
	entries, _, err := catalog.List(admin, nil, 0, 100)
	must(err)
	if len(entries) != 2 {
		t.Fatalf("admin catalog: %v", entries)
	}
	direction := entries[0].DirectionID
	must(db.Create(&models.DirectionAccess{DirectionID: direction, Role: models.DirectionRegistrar, UserUUID: registrar}).Error)
	for _, actor := range []access.Applicant{{ID: student, IsStudent: true}, {ID: registrar, IsStaff: true}, {ID: uuid.NewString(), IsAdmin: true}} {
		available, _, next, err := catalog.ListRequestServices(access.WithApplicant(ctx, actor), "", 0, 1)
		must(err)
		if len(available) != 0 || next != 0 {
			t.Fatalf("certificate-only catalog should be empty: %v, cursor %d", available, next)
		}
	}
	for _, entry := range entries {
		input := &api.CreateTaskRequest{ServiceId: entry.ID, Title: entry.Name, IdempotencyKey: "fesmu-certificate:99"}
		req := connect.NewRequest(input)
		authorize(req.Header(), student)
		if _, err := controller.CreateTask(ctx, req); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("direct order: %v", err)
		}
		preview := connect.NewRequest(&api.PreviewTaskRecipientRequest{ServiceId: entry.ID})
		authorize(preview.Header(), student)
		if _, err := controller.PreviewTaskRecipient(ctx, preview); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("preview: %v", err)
		}
		for user, want := range map[string]connect.Code{student: connect.CodePermissionDenied, registrar: connect.CodeFailedPrecondition} {
			list := connect.NewRequest(&api.ListTaskApplicantsRequest{ServiceId: entry.ID})
			authorize(list.Header(), user)
			if _, err := controller.ListTaskApplicants(ctx, list); connect.CodeOf(err) != want {
				t.Fatalf("applicants: %v, want %v", err, want)
			}
			intake := connect.NewRequest(&api.RegisterTaskForApplicantRequest{
				Task: input, ApplicantUuid: student, Channel: "phone", ReceivedAt: timestamppb.New(time.Now().Add(-time.Minute)),
			})
			authorize(intake.Header(), user)
			if _, err := controller.RegisterTaskForApplicant(ctx, intake); connect.CodeOf(err) != want {
				t.Fatalf("intake: %v, want %v", err, want)
			}
		}
	}
	var count int64
	must(db.Model(&models.Task{}).Count(&count).Error)
	if count != 0 {
		t.Fatalf("unexpected tasks: %d", count)
	}
	// The internal journal can still register an order without a faculty.
	registered, err := tasks.Create(ctx, service.TaskRegistration{
		ServiceID: entries[0].ID, Title: entries[0].Name, IdempotencyKey: "fesmu-certificate:99", CertificateRoute: new(string),
	}, student, "")
	must(err)
	history := connect.NewRequest(&api.GetMyTaskHistoryRequest{Uuid: registered.UUID})
	authorize(history.Header(), student)
	events, err := controller.GetMyTaskHistory(ctx, history)
	must(err)
	if len(events.Msg.Events) != 1 || events.Msg.Events[0].Kind != "registered" {
		t.Fatalf("journal order history: %v", events.Msg.Events)
	}

	// Code prefixes and directions do not determine the submission path.
	other, err := catalog.Create(admin, direction, "certificate-other", "Другая услуга", "", 0)
	must(err)
	must(db.Exec("INSERT INTO service_settings SELECT ?, initial_status_id, default_priority_id FROM service_settings WHERE service_id=?", other.ID, entries[0].ID).Error)
	available, _, next, err := catalog.ListRequestServices(ctx, "", 0, 1)
	must(err)
	if len(available) != 1 || available[0].ID != other.ID || next != 0 {
		t.Fatalf("ordinary service hidden by pagination: %v, cursor %d", available, next)
	}
	req := connect.NewRequest(&api.CreateTaskRequest{ServiceId: other.ID, Title: other.Name, IdempotencyKey: uuid.NewString()})
	authorize(req.Header(), student)
	_, err = controller.CreateTask(ctx, req)
	must(err)
}
