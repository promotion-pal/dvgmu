package grpc

import (
	"errors"
	"log/slog"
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

func TestTaskDepartmentRouting(t *testing.T) {
	db := taskAccessDB(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	it := mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_IT
	hr := mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_OTDEL_KADROV
	first, second, unknown := uuid.NewString(), uuid.NewString(), uuid.NewString()
	resolver, authorize := testTaskAuth(t, accessProfiles{departments: map[string][]mdmenum.UserEmployeeDepartment{first: {it}, second: {hr}}})
	svc := service.NewTaskService(storage.NewTaskStorage(db), time.UTC, nil)
	controller := NewTaskController(svc, resolver, slog.Default())
	dir := models.Direction{Code: "support", Name: "Support"}
	must(db.Create(&dir).Error)
	entry := models.Service{DirectionID: dir.ID, Code: "help", Name: "Help"}
	must(db.Create(&entry).Error)
	must(db.Exec(`INSERT INTO service_settings(service_id,initial_status_id,default_priority_id)
 SELECT ?, s.id, p.id FROM statuses s CROSS JOIN priorities p
 WHERE s.code='certificate-new' AND p.code='certificate-standard'`, entry.ID).Error)
	must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionRegistrar, UserUUID: first}).Error)
	must(db.Exec("INSERT INTO queues(code,name) VALUES ('one','One'),('two','Two'),('general','General'),('triage','Triage')").Error)
	must(db.Exec("UPDATE queues SET direction_id=? WHERE direction_id IS NULL", dir.ID).Error)
	must(db.Exec("UPDATE directions SET review_queue_code='triage' WHERE id=?", dir.ID).Error)
	rules := []models.ServiceRouteRule{
		{ApplicantDepartmentID: it.String(), QueueID: "one", Active: true},
		{ApplicantDepartmentID: hr.String(), QueueID: "two", Active: true},
		{QueueID: "general", Active: true},
	}
	routes := models.ServiceRoutes{ServiceID: entry.ID, Version: 1, Rules: rules}
	must(db.Create(&routes).Error)
	unauthorized := connect.NewRequest(&api.PreviewTaskRecipientRequest{ServiceId: entry.ID, ApplicantUuid: first})
	authorize(unauthorized.Header(), second)
	if _, err := controller.PreviewTaskRecipient(t.Context(), unauthorized); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("recipient of another applicant: %v", err)
	}
	check := func(author, registrar, want string, outcome models.RouteOutcome) {
		t.Helper()
		input := &api.CreateTaskRequest{ServiceId: entry.ID, Title: "Help", IdempotencyKey: uuid.NewString()}
		preview := connect.NewRequest(&api.PreviewTaskRecipientRequest{ServiceId: entry.ID})
		if registrar != "" {
			preview.Msg.ApplicantUuid = author
			authorize(preview.Header(), registrar)
		} else {
			authorize(preview.Header(), author)
		}
		recipient, err := controller.PreviewTaskRecipient(t.Context(), preview)
		must(err)
		if recipient.Msg.QueueCode != want || recipient.Msg.QueueName == "" {
			t.Fatalf("unexpected recipient %v", recipient.Msg)
		}
		input.ExpectedQueueCode = &recipient.Msg.QueueCode
		var id string
		if registrar == "" {
			req := connect.NewRequest(input)
			authorize(req.Header(), author)
			res, err := controller.CreateTask(t.Context(), req)
			must(err)
			if res.Msg.StatusName != "Заказана" || res.Msg.Task.CreatedAt == nil {
				t.Fatalf("incomplete receipt %v", res.Msg)
			}
			id = res.Msg.Task.Uuid
		} else {
			req := connect.NewRequest(&api.RegisterTaskForApplicantRequest{Task: input, ApplicantUuid: author, Channel: "phone", ReceivedAt: timestamppb.New(time.Now().Add(-time.Minute))})
			authorize(req.Header(), registrar)
			res, err := controller.RegisterTaskForApplicant(t.Context(), req)
			must(err)
			if res.Msg.StatusName != "Заказана" || res.Msg.Task.CreatedAt == nil {
				t.Fatalf("incomplete receipt %v", res.Msg)
			}
			id = res.Msg.Task.Uuid
		}
		var task models.Task
		must(db.Where("uuid=?", id).Take(&task).Error)
		if task.AuthorID != author || task.QueueID == nil {
			t.Fatalf("unexpected author %s or missing queue for %s", task.AuthorID, author)
		}
		if *task.QueueID != want || task.RoutingOutcome != outcome {
			t.Errorf("want %s (%s), got %s (%s)", want, outcome, *task.QueueID, task.RoutingOutcome)
		}
	}
	check(first, "", "one", models.RouteMatched)
	check(second, "", "two", models.RouteMatched)
	check(second, first, "two", models.RouteMatched)
	check(unknown, "", "general", models.RouteMatched)
	routes.Rules = rules[:2]
	must(db.Save(&routes).Error)
	check(unknown, "", "triage", models.RouteNotFound)
	routes.Rules = append(routes.Rules, models.ServiceRouteRule{ApplicantDepartmentID: hr.String(), QueueID: "one", Active: true})
	must(db.Save(&routes).Error)
	check(second, "", "triage", models.RouteAmbiguous)
	var certID int64
	must(db.Raw("SELECT service_id FROM certificate_services WHERE type_id=6").Scan(&certID).Error)
	for route, want := range map[string]string{"faculty:10": "cert-10", "": "cert-common"} {
		task, err := svc.Create(t.Context(), service.TaskRegistration{ServiceID: certID, Title: "Certificate", IdempotencyKey: uuid.NewString(), CertificateRoute: route}, first, "")
		must(err)
		if task.QueueID == nil || *task.QueueID != want {
			t.Errorf("certificate route %q: want %s", route, want)
		}
	}
}

func TestRequiredRoute(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := models.Direction{Code: "office", Name: "Приёмная"}
	must(db.Create(&dir).Error)
	entry := models.Service{DirectionID: dir.ID, Code: "letter", Name: "Обращение"}
	must(db.Create(&entry).Error)
	must(db.Exec(`INSERT INTO service_settings(service_id,initial_status_id,default_priority_id)
 SELECT ?, s.id, p.id FROM statuses s CROSS JOIN priorities p
 WHERE s.code='certificate-new' AND p.code='certificate-standard'`, entry.ID).Error)
	must(db.Exec("INSERT INTO queues(code,name) VALUES ('one','One'),('two','Two'),('triage','Triage')").Error)
	must(db.Exec("UPDATE queues SET direction_id=? WHERE direction_id IS NULL", dir.ID).Error)
	must(db.Exec("INSERT INTO review_queue_settings VALUES (1,'triage')").Error)
	catalog := NewCatalogController(service.NewCatalogService(storage.NewServiceStorage(db), nil), slog.Default())
	config := func() *api.GetServiceConfigurationResponse {
		res, err := catalog.GetServiceConfiguration(ctx, connect.NewRequest(&api.GetServiceConfigurationRequest{ServiceId: entry.ID}))
		must(err)
		return res.Msg
	}
	save := func(required *bool, routes ...*api.ServiceRouteRule) {
		c := config()
		c.Service.RequiredRoute = required
		_, err := catalog.SaveServiceConfiguration(ctx, connect.NewRequest(&api.SaveServiceConfigurationRequest{
			Service: c.Service, Form: c.Form, Routes: routes, ExpectedVersion: c.Version,
		}))
		must(err)
	}
	resolver, authorize := testTaskAuth(t, accessProfiles{})
	controller := NewTaskController(service.NewTaskService(storage.NewTaskStorage(db), time.UTC, nil), resolver, slog.Default())
	author := uuid.NewString()
	req := connect.NewRequest(&api.CreateTaskRequest{ServiceId: entry.ID, Title: "Letter", IdempotencyKey: uuid.NewString()})
	authorize(req.Header(), author)
	blocked := func() {
		t.Helper()
		_, err := controller.CreateTask(ctx, req)
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || err == nil {
			t.Fatalf("expected routing failure, got %v", err)
		}
		var total int64
		must(db.Model(&models.Task{}).Where("service_id=?", entry.ID).Count(&total).Error)
		if total != 0 {
			t.Fatal("unroutable letter persisted")
		}
	}
	on, off := true, false
	initial := config()
	if initial.Service.GetRequiredRoute() {
		t.Fatal("unexpected default")
	}
	directions := service.NewDirectionService(storage.NewDirectionStorage(db))
	otherCode := "triage"
	if _, err := directions.CreateWithReviewQueue(ctx, "other", "Other", 0, &otherCode); err == nil {
		t.Fatal("foreign queue on new direction")
	}
	other, err := directions.CreateWithReviewQueue(ctx, "other", "Other", 0, nil)
	must(err)
	blocked() // A legacy global setting cannot receive this direction’s requests.
	must(db.Exec("UPDATE directions SET review_queue_code='triage' WHERE id=?", dir.ID).Error)
	must(db.Exec("UPDATE queues SET active=false WHERE code='triage'").Error)
	blocked()
	if _, err := directions.Update(ctx, dir.ID, service.DirectionUpdate{ReviewQueueCode: &otherCode}); err == nil {
		t.Fatal("disabled reserve accepted")
	}
	must(db.Exec("UPDATE queues SET active=true WHERE code='triage'").Error)
	secondReserve := "other-reserve"
	must(db.Create(&models.Queue{Code: secondReserve, Name: "Reserve", DirectionID: &other.ID, Active: true}).Error)
	other, err = directions.Update(ctx, other.ID, service.DirectionUpdate{ReviewQueueCode: &secondReserve})
	must(err)
	if directionMessage(other, false).ReviewQueueCode != nil || directionMessage(other, true).GetReviewQueueCode() != secondReserve {
		t.Fatal("reserve visibility")
	}

	save(&on)
	if initial.Version == config().Version {
		t.Fatal("version unchanged")
	}
	blocked()
	save(nil) // An older editor must preserve the setting.
	if !config().Service.GetRequiredRoute() {
		t.Fatal("lost route policy")
	}
	save(&on, &api.ServiceRouteRule{QueueId: "one", Active: &off})
	blocked()
	one := &api.ServiceRouteRule{QueueId: "one", Active: &on}
	save(&on, one, &api.ServiceRouteRule{QueueId: "two", Active: &on})
	blocked()
	save(&on, one)
	must(db.Exec("UPDATE queues SET active=false WHERE code='one'").Error)
	blocked()
	must(db.Exec("UPDATE queues SET active=true WHERE code='one'").Error)
	submit := func(want string) string {
		res, err := controller.CreateTask(ctx, req)
		must(err)
		var task models.Task
		must(db.Where("uuid=?", res.Msg.Task.Uuid).Take(&task).Error)
		if task.QueueID == nil || *task.QueueID != want {
			t.Fatalf("expected queue %s", want)
		}
		return task.UUID
	}
	c := config()
	c.Service.DescriptionRequired = &on
	_, err = catalog.SaveServiceConfiguration(ctx, connect.NewRequest(&api.SaveServiceConfigurationRequest{Service: c.Service, Form: c.Form, Routes: c.Routes, ExpectedVersion: c.Version}))
	must(err)
	if !config().Service.GetDescriptionRequired() {
		t.Fatal("description setting missing")
	}
	req.Msg.Description = "  "
	blocked()
	req.Msg.Description = "Текст обращения"
	oldQueue := "two"
	req.Msg.ExpectedQueueCode = &oldQueue
	blocked()
	req.Msg.ExpectedQueueCode = &one.QueueId
	id := submit("one")
	save(&off)
	if submit("one") != id {
		t.Fatal("duplicate after retry")
	}
	req.Msg.IdempotencyKey = uuid.NewString()
	req.Msg.ExpectedQueueCode = nil
	registered := submit("triage")
	// Simulate an old registration without any destination.
	var old models.Task
	must(db.Where("uuid=?", registered).Take(&old).Error)
	must(db.Model(&old).Update("queue_id", nil).Error)
	store := storage.NewQueueStorage(db)
	actor := uuid.NewString()
	recoverOne := func() error { return store.RecoverReviewTask(ctx, actor, old.Number, "triage", dir.ID) }
	if recoverOne() == nil {
		t.Fatal("recovered without permissions")
	}
	must(db.Create(&models.QueueViewAccess{QueueCode: "triage", UserUUID: actor}).Error)
	must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionAssigner, UserUUID: actor}).Error)
	must(db.Model(&old).Update("confidential", true).Error)
	if recoverOne() == nil {
		t.Fatal("confidential task recovered into shared queue")
	}
	must(db.Model(&old).Update("confidential", false).Error)
	must(db.Create(&models.DirectionAccess{DirectionID: other.ID, Role: models.DirectionAssigner, UserUUID: actor}).Error)
	_, err = directions.Update(ctx, other.ID, service.DirectionUpdate{ReviewQueueCode: &otherCode})
	if err == nil {
		t.Fatal("foreign reserve accepted")
	}
	if store.RecoverReviewTask(ctx, actor, old.Number, "triage", other.ID) == nil {
		t.Fatal("recovered through a different direction sharing this queue")
	}
	clear := ""
	cleared, err := directions.Update(ctx, other.ID, service.DirectionUpdate{ReviewQueueCode: &clear})
	must(err)
	if cleared.ReviewQueueCode != nil {
		t.Fatal("reserve not cleared")
	}
	if store.RecoverReviewTask(ctx, actor, old.Number, "one", dir.ID) == nil {
		t.Fatal("unexpected destination")
	}
	must(recoverOne())
	if recoverOne() == nil {
		t.Fatal("duplicate recovery")
	}
	var restored models.Task
	must(db.Where("uuid=?", registered).Take(&restored).Error)
	if restored.QueueID == nil || *restored.QueueID != "triage" || restored.Version != old.Version+1 {
		t.Fatal("missing recovery")
	}
	var count int64
	must(db.Model(&models.TaskEvent{}).Where("task_id=? AND actor_id=? AND internal AND data->>'reason'='manual_recovery'", old.ID, actor).Count(&count).Error)
	if count != 1 {
		t.Fatal("missing recovery audit")
	}
}

func TestQueueOwnership(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	dirs := []models.Direction{{Code: "first-owner", Name: "Отдел 1"}, {Code: "second-owner", Name: "Отдел 2"}}
	if err := db.Create(&dirs).Error; err != nil {
		t.Fatal(err)
	}
	queues := service.NewQueueService(storage.NewQueueStorage(db))
	if _, err := queues.Create(ctx, "missing-owner", "Без направления", 0); err == nil {
		t.Fatal("missing direction")
	}
	q, err := queues.Create(ctx, "owned", "Очередь", dirs[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := queues.Update(ctx, q.Code, nil, nil, &dirs[1].ID); err == nil {
		t.Fatal("ownership changed")
	}
	entry := models.Service{Code: "owned", Name: "Услуга", DirectionID: dirs[1].ID}
	if err := db.Create(&entry).Error; err != nil {
		t.Fatal(err)
	}
	routes := models.ServiceRoutes{ServiceID: entry.ID, Version: 1, Rules: []models.ServiceRouteRule{{QueueID: q.Code, Active: true}}}
	store := storage.NewServiceRoutesStorage(db)
	if err := store.Replace(ctx, routes, 0); !errors.Is(err, storage.ErrServiceRouteQueueUnavailable) {
		t.Fatalf("foreign queue: %v", err)
	}
	if err := db.Exec("INSERT INTO queues(code,name) VALUES ('old-queue','Старая очередь')").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := queues.Update(ctx, "old-queue", nil, nil, &dirs[1].ID); err != nil {
		t.Fatal(err)
	}
	routes.Rules[0].QueueID = "old-queue"
	if err := store.Replace(ctx, routes, 0); err != nil {
		t.Fatal(err)
	}
}
