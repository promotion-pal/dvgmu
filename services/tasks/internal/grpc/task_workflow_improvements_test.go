package grpc

import (
	"context"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"errors"
	entity "fesmu/contract/tasks/entity"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"os"
	"testing"
	"time"
)

func TestVisitorWorkflow(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	dir := models.Direction{Code: "visits", Name: "Визиты"}
	must(db.Create(&dir).Error)
	author, dispatcher, host, guard, stranger := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	security := models.Direction{Code: "security", Name: "Охрана"}
	must(db.Create(&security).Error)
	must(db.Create(&models.DirectionAccess{DirectionID: security.ID, Role: models.DirectionAssigner, UserUUID: dispatcher}).Error)
	for _, q := range []string{"host", "alternate", "security"} {
		owner := dir.ID
		if q == "security" {
			owner = security.ID
		}
		must(db.Create(&models.Queue{DirectionID: &owner, Code: q, Name: q}).Error)
		must(db.Create(&models.QueueViewAccess{QueueCode: q, UserUUID: dispatcher}).Error)
	}
	must(db.Create(&models.QueueViewAccess{QueueCode: "security", UserUUID: guard}).Error)
	must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionAssigner, UserUUID: dispatcher}).Error)
	must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionExecutor, UserUUID: host}).Error)
	status := func(code string, end bool) int64 {
		s := models.Status{Code: code, Name: code, Terminal: end}
		must(db.Create(&s).Error)
		return s.ID
	}
	first, second, approved, rejected := status("first", false), status("second", false), status("approved", true), status("rejected", true)
	priority := models.Priority{Code: "normal", Name: "Обычный"}
	must(db.Create(&priority).Error)
	store := storage.NewTaskStorage(db)
	svc := service.NewTaskService(store, time.UTC, nil)
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	form := &entity.ServiceFormSchema{}
	yes := true
	form.Fields = []*entity.FormField{
		{Code: "start", Name: "Начало", Required: &yes, Type: entity.FormFieldType_FORM_FIELD_TYPE_TIME},
		{Code: "finish", Name: "Конец", Required: &yes, Type: entity.FormFieldType_FORM_FIELD_TYPE_TIME, AfterTimeField: "start"},
		{Code: "department", Name: "Отдел", Required: &yes, Type: entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE, Settings: &entity.FormField_Choice{Choice: &entity.FormChoiceSettings{Options: []*entity.FormChoiceOption{{Code: "a", Name: "A"}, {Code: "b", Name: "B"}}}}},
	}
	must(db.Exec("INSERT INTO task_group_grants(group_id,scope,role) VALUES(7,?::bigint::text,'executor')", security.ID).Error)
	must(db.Exec("INSERT INTO task_group_members VALUES(7,?,now()+interval '1 hour')", guard).Error)
	id, e := catalog.SaveConfiguration(ctx, models.Service{DirectionID: dir.ID, Code: "visit", Name: "Визит", Active: false, DescriptionRequired: true, RequiredRoute: true}, "", form, &models.ServiceSettings{InitialStatusID: first, DefaultPriorityID: priority.ID}, nil)
	must(e)
	cfg, _, e := catalog.GetConfiguration(ctx, id)
	must(e)
	reject := models.WorkflowAction{Code: "reject", Name: "Отказать", RequiresComment: true, CloseStatusID: rejected}
	_, e = service.NewServiceRoutesService(storage.NewServiceRoutesStorage(db)).UpdateWorkflow(ctx, id, 0, workflowStageModels(workflowStageMessages([]models.WorkflowStage{
		{Code: "host", ExecutorUUIDs: []string{host}, EntryByField: &models.WorkflowFieldTransition{FieldCode: "department", NextStageByValue: map[string]string{"a": "host", "b": "alternate"}}, Name: "Принимающая сторона", QueueCode: "host", StatusID: first, Actions: []models.WorkflowAction{{Code: "confirm", Name: "Подтвердить", NextStageCode: "security"}, reject}},
		{Code: "alternate", Name: "Другой отдел", QueueCode: "alternate", StatusID: first, Actions: []models.WorkflowAction{{Code: "confirm", Name: "Подтвердить", NextStageCode: "security"}, reject}},
		{Code: "security", ExecutorGroupIDs: []int64{7}, Name: "Безопасность", QueueCode: "security", StatusID: second, Actions: []models.WorkflowAction{{Code: "approve", Name: "Согласовать", ResultText: "Пропуск согласован", CloseStatusID: approved}, reject}},
	})))
	must(e)
	enabled := true
	_, e = catalog.Update(ctx, id, service.ServiceUpdate{Active: &enabled})
	must(e)
	_, _, e = service.NewServiceFormService(storage.NewServiceFormStorage(db)).Update(ctx, id, cfg.Form.Version, &entity.ServiceFormSchema{})
	if !errors.Is(e, storage.ErrServiceWorkflowFormReference) {
		t.Fatal("removed routing field", e)
	}
	if _, e = svc.PreviewRecipient(ctx, id, "", nil); !errors.Is(e, storage.ErrTaskWorkflowFieldValue) {
		t.Fatal("missing choice", e)
	}
	create := func(body, end, dept string) (models.Task, error) {
		fields, e := structpb.NewStruct(map[string]any{"start": "11:00", "finish": end, "department": dept})
		must(e)
		return svc.Create(ctx, service.TaskRegistration{ServiceID: id, FormVersion: cfg.Form.Version, Title: "Визит", Description: body, ExtraFields: fields, IdempotencyKey: uuid.NewString()}, author, "")
	}
	_, e = create(" ", "12:00", "a")
	if e == nil {
		t.Fatal("blank purpose")
	}
	for _, end := range []string{"11:00", "10:00", "25:30", "9:00", "12:60"} {
		if _, e = create("Встреча", end, "b"); !errors.Is(e, service.ErrInvalidTask) {
			t.Fatal(end, e)
		}
	}
	q, e := svc.PreviewRecipient(ctx, id, "", map[string]string{"department": "b"})
	must(e)
	other, e := create("Встреча", "12:00", "b")
	must(e)
	if q.Code != "alternate" || *other.QueueID != q.Code {
		t.Fatal("alternate route")
	}
	assign := func(u, user string, v int64) error {
		_, err := svc.AssignTask(ctx, dispatcher, u, user, v, false, "", func(context.Context, string) error { return nil })
		return err
	}
	for _, scenario := range []string{"first refusal", "second refusal", "approve", "expired membership", "race"} {
		x, e := create("Встреча", "12:00", "a")
		must(e)
		u := x.UUID
		if *x.QueueID != "host" {
			t.Fatal("wrong recipient")
		}
		if _, e := store.GetInQueue(ctx, guard, "security", u); !errors.Is(e, gorm.ErrRecordNotFound) {
			t.Fatal("early access", e)
		}
		if assign(u, stranger, 1) == nil || assign(u, guard, 1) == nil {
			t.Fatal("ineligible assignee")
		}
		must(assign(u, host, 1))
		available, err := svc.GetWorkflowActions(ctx, host, u)
		must(err)
		if available.StageName != "Принимающая сторона" {
			t.Fatal(available.StageName)
		}
		act := func(user, action, comment string, v int64) error {
			result, e := svc.ExecuteWorkflowAction(ctx, user, u, action, comment, v)
			if e == nil && action == "confirm" && result.StageName != "Безопасность" {
				t.Fatal(result.StageName)
			}
			return e
		}
		if act(host, "approve", "", 2) == nil || act(guard, "approve", "", 2) == nil || act(host, "reject", "", 2) == nil {
			t.Fatal("invalid transition")
		}
		if scenario == "race" {
			var schema string
			must(db.Raw("select current_schema()").Scan(&schema).Error)
			db2, e := gorm.Open(postgres.Open(os.Getenv("TASKS_TEST_DSN")+" search_path="+schema), &gorm.Config{})
			must(e)
			pool, e := db2.DB()
			must(e)
			defer pool.Close()
			concurrent := service.NewTaskService(storage.NewTaskStorage(db2), time.UTC, nil)
			start := make(chan bool)
			ch := make(chan error, 2)
			for _, code := range []string{"confirm", "reject"} {
				go func(c string) {
					<-start
					_, e := concurrent.ExecuteWorkflowAction(ctx, host, u, c, "reason", 2)
					ch <- e
				}(code)
			}
			close(start)
			a, b := <-ch, <-ch

			if (a == nil) == (b == nil) {
				t.Fatal("race")
			}
			continue
		}
		if scenario == "first refusal" {
			must(act(host, "reject", "Отказ 1", 2))
		} else {
			must(act(host, "confirm", "Согласовано", 2))
			must(act(host, "confirm", "Согласовано", 2))
			y, e := store.GetInQueue(ctx, guard, "security", u)
			must(e)
			if y.DirectionID != dir.ID {
				t.Fatal("original direction changed")
			}
			if y.AssigneeUUID != nil || y.Version != 3 || y.StatusID != second {
				t.Fatal("handoff")
			}
			roster, err := store.ListAssignmentRoster(ctx, u, dispatcher, "", 10)
			must(err)
			if len(roster) != 1 || roster[0] != guard {
				t.Fatal("unexpected security roster", roster)
			}
			if !errors.Is(assign(u, host, 3), storage.ErrAssigneeIneligible) {
				t.Fatal("host assigned to security")
			}
			if scenario == "expired membership" {
				must(assign(u, guard, 3))
				must(db.Exec("UPDATE task_group_members SET valid_until=now() WHERE group_id=7").Error)
				if !errors.Is(act(guard, "approve", "", 4), storage.ErrTaskWorkflowAccess) {
					t.Fatal("expired membership")
				}
				must(db.Exec("UPDATE task_group_members SET valid_until=now()+interval '1 hour' WHERE group_id=7").Error)
				continue
			}
			must(assign(u, guard, 3))
			if act(host, "approve", "", 4) == nil || act(guard, "reject", "", 4) == nil {
				t.Fatal("unauthorized")
			}
			if scenario == "approve" {
				must(act(guard, "approve", "", 4))
				must(act(guard, "approve", "", 4))
			} else {
				must(act(guard, "reject", "Отказ 2", 4))
			}
		}
		mine, e := store.GetMine(ctx, author, u)
		must(e)
		if mine.Result == nil || mine.CompletedAt == nil || mine.Number != x.Number {
			t.Fatal("result")
		}
		checkWorkflowAlerts(t, db, u)
		want := rejected
		if scenario == "approve" {
			want = approved
			if *mine.Result != "Пропуск согласован" {
				t.Fatal(*mine.Result)
			}
		}
		if mine.StatusID != want {
			t.Fatal(scenario, mine.StatusName, *mine.Result)
		}
	}

	routes := service.NewServiceRoutesService(storage.NewServiceRoutesStorage(db))
	workflow, e := routes.GetWorkflow(ctx, id)
	must(e)
	workflow.Stages[0].EntryByField = nil
	confirm := &workflow.Stages[0].Actions[0]
	confirm.NextStageCode = ""
	confirm.FieldTransition = &models.WorkflowFieldTransition{FieldCode: "department", NextStageByValue: map[string]string{"a": "security", "b": "alternate"}}
	_, e = routes.UpdateWorkflow(ctx, id, workflow.Version, workflow.Stages)
	must(e)
	saved, e := create("Встреча", "12:00", "b")
	must(e)
	forms := service.NewServiceFormService(storage.NewServiceFormStorage(db))
	_, _, e = forms.Update(ctx, id, cfg.Form.Version, &entity.ServiceFormSchema{})
	if !errors.Is(e, storage.ErrServiceWorkflowFormReference) {
		t.Fatal("removed field used by action without an entry condition", e)
	}
	current, schema, e := catalog.GetConfiguration(ctx, id)
	must(e)
	for _, field := range schema.Fields {
		if field.Code == "department" {
			field.GetChoice().Options = field.GetChoice().Options[:1]
		}
	}
	_, e = catalog.SaveConfiguration(ctx, current.Entry, current.Version(), schema, &current.Settings, current.Routes.Rules)
	if !errors.Is(e, storage.ErrServiceWorkflowFormReference) {
		t.Fatal("removed option used by action", e)
	}
	confirm.FieldTransition, confirm.NextStageCode = nil, "security"
	_, e = routes.UpdateWorkflow(ctx, id, workflow.Version+1, workflow.Stages)
	must(e)
	_, _, e = forms.Update(ctx, id, cfg.Form.Version, &entity.ServiceFormSchema{})
	must(e)
	must(assign(saved.UUID, host, saved.Version))
	next, e := svc.ExecuteWorkflowAction(ctx, host, saved.UUID, "confirm", "", saved.Version+1)
	must(e)
	if next.StageCode != "alternate" {
		t.Fatal("existing task lost its workflow snapshot", next)
	}
}
