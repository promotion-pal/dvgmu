package grpc

import (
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
	must(db.Exec("INSERT INTO review_queue_settings VALUES (1,'triage')").Error)
	rules := []models.ServiceRouteRule{
		{ApplicantDepartmentID: it.String(), QueueID: "one", Active: true},
		{ApplicantDepartmentID: hr.String(), QueueID: "two", Active: true},
		{QueueID: "general", Active: true},
	}
	routes := models.ServiceRoutes{ServiceID: entry.ID, Version: 1, Rules: rules}
	must(db.Create(&routes).Error)
	check := func(author, registrar, want string, outcome models.RouteOutcome) {
		t.Helper()
		input := &api.CreateTaskRequest{ServiceId: entry.ID, Title: "Help", IdempotencyKey: uuid.NewString()}
		var id string
		if registrar == "" {
			req := connect.NewRequest(input)
			authorize(req.Header(), author)
			res, err := controller.CreateTask(t.Context(), req)
			must(err)
			id = res.Msg.Task.Uuid
		} else {
			req := connect.NewRequest(&api.RegisterTaskForApplicantRequest{Task: input, ApplicantUuid: author, Channel: "phone", ReceivedAt: timestamppb.New(time.Now().Add(-time.Minute))})
			authorize(req.Header(), registrar)
			res, err := controller.RegisterTaskForApplicant(t.Context(), req)
			must(err)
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
