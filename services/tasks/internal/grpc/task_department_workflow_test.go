package grpc

import (
	"context"
	"errors"
	"log/slog"
	"net/http/httptest"
	"testing"
	"time"

	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"fesmu/contract/mdm/service/serviceconnect"
	"fesmu/contract/tasks/entity"
	"github.com/google/uuid"
)

func TestDepartmentWorkflow(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := models.Direction{Code: "travel", Name: "Командировки"}
	must(db.Create(&dir).Error)
	for _, code := range []string{"common", "it", "office", "accounting"} {
		must(db.Create(&models.Queue{DirectionID: &dir.ID, Code: code, Name: code}).Error)
	}
	status := func(code string, terminal bool) int64 {
		s := models.Status{Code: code, Name: code, Terminal: terminal}
		must(db.Create(&s).Error)
		return s.ID
	}
	first, second, done := status("approval", false), status("processing", false), status("done", true)
	priority := models.Priority{Code: "normal", Name: "Обычный"}
	must(db.Create(&priority).Error)
	author, dispatcher, manager := uuid.NewString(), uuid.NewString(), uuid.NewString()
	must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionAssigner, UserUUID: dispatcher}).Error)
	must(db.Create(&models.QueueViewAccess{QueueCode: "it", UserUUID: dispatcher}).Error)
	must(db.Exec("INSERT INTO task_group_grants(group_id,scope,role) VALUES(7,?::bigint::text,'executor')", dir.ID).Error)
	must(db.Exec("INSERT INTO task_group_members VALUES(7,?,now()+interval '1 hour')", manager).Error)
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	routes := service.NewServiceRoutesService(storage.NewServiceRoutesStorage(db))
	svc := service.NewTaskService(storage.NewTaskStorage(db), time.UTC, nil)
	rules := []models.ServiceRouteRule{
		{Active: true, QueueID: "common"},
		{Active: true, ApplicantDepartmentID: "101", QueueID: "it"},
		{Active: true, ApplicantDepartmentID: "202", QueueID: "office"},
		{Active: false, ApplicantDepartmentID: "303", QueueID: "office"},
	}
	stages := []models.WorkflowStage{
		{Code: "manager", Name: "Руководитель", RouteByDepartment: true, StatusID: first, ExecutorGroupIDs: []int64{7}, Actions: []models.WorkflowAction{{Code: "approve", Name: "Согласовать", NextStageCode: "accounting"}}},
		{Code: "accounting", Name: "Бухгалтерия", QueueCode: "accounting", StatusID: second, Actions: []models.WorkflowAction{{Code: "finish", Name: "Завершить", CloseStatusID: done}}},
	}
	id, err := catalog.SaveWithProcessing(ctx, models.Service{DirectionID: dir.ID, Code: "trip", Name: "Командировка", Active: true}, "", &entity.ServiceFormSchema{}, &models.ServiceSettings{InitialStatusID: first, DefaultPriorityID: priority.ID}, rules, nil, workflowStageModels(workflowStageMessages(stages)), nil)
	must(err)
	cfg, _, err := catalog.GetConfiguration(ctx, id)
	must(err)
	create := func(dept, want string) (models.Task, error) {
		return svc.Create(ctx, service.TaskRegistration{ServiceID: id, FormVersion: cfg.Form.Version, Title: "Командировка", ExpectedQueueCode: &want, IdempotencyKey: uuid.NewString()}, author, dept)
	}
	// Exercise editing an existing workflow as well as wizard creation.
	fixed := append([]models.WorkflowStage(nil), stages...)
	fixed[0].RouteByDepartment = false
	fixed[0].QueueCode = "common"
	_, err = routes.UpdateWorkflow(ctx, id, 1, fixed)
	must(err)
	preview, err := svc.PreviewRecipient(ctx, id, "101", nil)
	must(err)
	if preview.Code != "common" {
		t.Fatal("fixed entry was rerouted")
	}
	_, err = routes.UpdateWorkflow(ctx, id, 2, stages)
	must(err)
	workflow, err := routes.GetWorkflow(ctx, id)
	must(err)
	if !workflow.Stages[0].RouteByDepartment || workflow.Stages[0].QueueCode != "" {
		t.Fatal("dynamic entry not persisted")
	}

	profiles := accessProfiles{departments: map[string][]int64{author: {101}, "multiple": {101, 202}}}
	_, handler := serviceconnect.NewUserServiceHandler(profiles)
	server := httptest.NewServer(handler)
	defer server.Close()
	resolver := access.NewApplicantResolver("", serviceconnect.NewUserServiceClient(server.Client(), server.URL), slog.Default())
	if resolver.DepartmentID(ctx, author) != "101" || resolver.DepartmentID(ctx, "multiple") != "" {
		t.Fatal("unexpected MDM route key")
	}
	var trip models.Task
	for dept, want := range map[string]string{"101": "it", "202": "office", "303": "common", "": "common", "999": "common"} {
		q, err := svc.PreviewRecipient(ctx, id, dept, nil)
		must(err)
		x, err := create(dept, want)
		must(err)
		if q.Code != want || x.QueueID == nil || *x.QueueID != want || *x.StatusID != first {
			t.Fatal(dept, q.Code, x.QueueID)
		}
		if dept == "101" {
			trip = x
		}
	}
	if _, err := routes.Update(ctx, id, 1, rules[1:]); !errors.Is(err, storage.ErrServiceWorkflowReference) {
		t.Fatal("missing default", err)
	}
	if _, err := routes.Update(ctx, id, 1, append(rules, models.ServiceRouteRule{Active: true, ApplicantDepartmentID: "101", QueueID: "office"})); !errors.Is(err, storage.ErrServiceWorkflowReference) {
		t.Fatal("ambiguous", err)
	}
	rules[1].QueueID = "office"
	_, err = routes.Update(ctx, id, 1, rules)
	must(err)
	if _, err = create("101", "it"); !errors.Is(err, storage.ErrRecipientChanged) {
		t.Fatal("stale preview", err)
	}
	// Changing the route must not invalidate an existing task or affect the next stage.
	_, err = svc.AssignTask(ctx, dispatcher, trip.UUID, manager, 1, false, "", func(context.Context, string) error { return nil })
	must(err)
	_, err = svc.ExecuteWorkflowAction(ctx, manager, trip.UUID, "approve", "", 2)
	must(err)
	var stored models.Task
	must(db.Take(&stored, trip.ID).Error)
	if *stored.QueueID != "accounting" || *stored.StatusID != second || stored.AssigneeUUID != nil {
		t.Fatal("incorrect handoff")
	}
	must(db.Model(&models.Queue{}).Where("code = ?", "office").Update("active", false).Error)
	if _, err = svc.PreviewRecipient(ctx, id, "101", nil); !errors.Is(err, storage.ErrRequiredRouteUnavailable) {
		t.Fatal("inactive queue", err)
	}
	if _, err = create("101", "office"); !errors.Is(err, storage.ErrRequiredRouteUnavailable) {
		t.Fatal("inactive queue", err)
	}
}
