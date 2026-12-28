package grpc

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
)

func TestConfidentialDispatch(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	store := storage.NewTaskStorage(db)
	tasks := service.NewTaskService(store, time.UTC, nil)
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	resolver, authorize := testTaskAuth(t, accessProfiles{})
	controller := NewTaskController(tasks, resolver, slog.Default())
	author, dispatcher, first, next, other := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	must(db.Exec("INSERT INTO queues(code,name) VALUES ('triage','Triage')").Error)

	var settings models.ServiceSettings
	must(db.Raw("SELECT s.id AS initial_status_id,p.id AS default_priority_id FROM statuses s CROSS JOIN priorities p WHERE s.code='certificate-new' AND p.code='certificate-standard'").Scan(&settings).Error)
	form := &entity.ServiceFormSchema{Fields: []*entity.FormField{{
		Code: "file", Name: "File", Type: entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT,
		Settings: &entity.FormField_Attachment{Attachment: &entity.FormAttachmentSettings{AllowedMimeTypes: []string{"application/pdf"}, MaxFiles: 1, MaxFileSizeBytes: 1024}},
	}}}
	files, err := structpb.NewStruct(map[string]any{"file": []any{map[string]any{"name": "secret.pdf", "content": "JVBERi0xLjQ="}}})
	must(err)
	for _, code := range []string{"psychology", "security"} {
		dir := models.Direction{Code: code, Name: code}
		must(db.Create(&dir).Error)
		must(db.Exec("UPDATE directions SET review_queue_code='triage' WHERE id=?", dir.ID).Error)
		must(db.Create(&models.Queue{DirectionID: &dir.ID, Code: code, Name: code, Active: true}).Error)
		grant := func(user string, role models.DirectionAccessRole) {
			must(db.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: role, UserUUID: user}).Error)
		}
		grant(dispatcher, models.DirectionAssigner)
		grant(dispatcher, models.DirectionRegistrar)
		for _, user := range []string{first, next, dispatcher} {
			grant(user, models.DirectionExecutor)
			must(db.Create(&models.QueueViewAccess{QueueCode: code, UserUUID: user}).Error)
		}
		entry := models.Service{Code: code, Name: code, DirectionID: dir.ID, Active: true, Confidential: true}
		id, err := catalog.SaveConfiguration(ctx, entry, "", form, &settings, []models.ServiceRouteRule{{QueueID: code, Active: true}})
		must(err)
		// Simulate a queue being disabled after the service went live.
		must(db.Model(&models.Queue{}).Where("code=?", code).Update("active", false).Error)
		config, _, err := catalog.GetConfiguration(ctx, id)
		must(err)
		if !config.Entry.Confidential {
			t.Fatal("missing confidentiality flag")
		}
		submit := func() (models.Task, error) {
			return tasks.Create(ctx, service.TaskRegistration{ServiceID: id, FormVersion: config.Form.Version, Title: "secret title", Description: "secret body", ExtraFields: files, IdempotencyKey: uuid.NewString()}, author, "")
		}
		if _, err := submit(); !errors.Is(err, storage.ErrRequiredRouteUnavailable) {
			t.Fatalf("triage fallback: %v", err)
		}
		must(db.Model(&models.Queue{}).Where("code=?", code).Update("active", true).Error)
		version := config.Version()

		_, err = catalog.SaveConfiguration(ctx, config.Entry, version, form, &settings, []models.ServiceRouteRule{{QueueID: code, Active: true}})
		must(err)
		if err := store.CheckIntakeGrant(ctx, dispatcher, id); !errors.Is(err, storage.ErrTaskIntakeAccessDenied) {
			t.Fatalf("delegation: %v", err)
		}
		task, err := submit()
		must(err)
		if !task.Confidential || strings.Contains(task.Title, "secret") {
			t.Fatal("sensitive title")
		}
		checkContent := func(details models.TaskDetails, err error) {
			t.Helper()
			must(err)
			if details.Description != "secret body" || !strings.Contains(details.ExtraFields, "secret.pdf") {
				t.Fatal("missing content")
			}
		}
		checkContent(store.GetMine(ctx, author, task.UUID))
		if _, err := store.GetMine(ctx, other, task.UUID); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("other author: %v", err)
		}
		checkHidden := func(actor string) {
			t.Helper()
			list, err := store.ListQueue(ctx, actor, code, models.TaskListFilter{}, nil, 10)
			must(err)
			if len(list) != 0 {
				t.Fatal("queue visible")
			}
			if _, err := store.GetInQueue(ctx, actor, code, task.UUID); !errors.Is(err, gorm.ErrRecordNotFound) {
				t.Fatalf("queue detail: %v", err)
			}
			if _, err := store.GetAssigned(ctx, actor, task.UUID); !errors.Is(err, gorm.ErrRecordNotFound) {
				t.Fatalf("assignment: %v", err)
			}
		}
		checkHidden(first)
		assign := func(user string, version int64) error {
			_, err := store.Assign(ctx, task.UUID, dispatcher, user, version, version > 1, "rotation", func(context.Context, string) error { return nil })
			return err
		}
		if !errors.Is(assign(dispatcher, 1), storage.ErrAssigneeIneligible) {
			t.Fatal("self assignment")
		}
		must(assign(first, 1))
		checkContent(store.GetAssigned(ctx, first, task.UUID))
		checkHidden(next)
		for _, actor := range []string{first, other, dispatcher} {
			active := true
			all, err := store.ListQueue(ctx, actor, "", models.TaskListFilter{AllQueues: true, QueueActive: &active, PriorityFirst: true}, nil, 10)
			must(err)
			found := false
			for _, row := range all {
				if row.UUID == task.UUID {
					found = true
					if row.QueueCode != code || !row.Confidential || row.ServiceID != 0 || strings.Contains(row.Title, "secret") {
						t.Fatalf("invalid aggregate row: %+v", row)
					}
				}
			}
			if found != (actor == dispatcher) {
				t.Fatal("incorrect aggregate visibility")
			}
		}
		list, err := store.ListQueue(ctx, dispatcher, code, models.TaskListFilter{PriorityFirst: true}, nil, 10)
		must(err)
		if len(list) != 1 || list[0].Number != task.Number || list[0].AssigneeUUID != nil || list[0].ServiceID != 0 || strings.Contains(list[0].Title, "secret") {
			t.Fatal("unsafe dispatcher list")
		}
		req := connect.NewRequest(&api.GetQueueTaskRequest{Uuid: task.UUID, QueueCode: code})
		authorize(req.Header(), dispatcher)
		res, err := controller.GetQueueTask(ctx, req)
		must(err)
		if !res.Msg.Task.AssignmentOnly || !res.Msg.Task.HasAssignee || res.Msg.AssigneeUuid != nil || res.Msg.FormSchema != nil || strings.Contains(res.Msg.String(), "secret") || strings.Contains(res.Msg.String(), author) {
			t.Fatal("unsafe dispatch response")
		}
		if _, err := store.GetQueueTaskHistory(ctx, dispatcher, code, task.UUID, 0, 10); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("dispatch history: %v", err)
		}
		if _, err := store.Transfer(ctx, task.UUID, dispatcher, "triage", "reason", 2); !errors.Is(err, storage.ErrTaskTransferUnavailable) {
			t.Fatalf("transfer: %v", err)
		}
		must(assign(next, 2))
		checkHidden(first)
		checkContent(store.GetAssigned(ctx, next, task.UUID))
		summary, err := store.GetSLASummary(ctx, dispatcher, models.TaskSLASummaryFilter{}, time.Now())
		must(err)
		if summary.TotalTasks != 0 || len(summary.Assignees) != 0 || len(summary.Activity) != 0 {
			t.Fatal("included in report")
		}
		if code == "security" {
			setMode := func(enabled bool) {
				current, schema, err := catalog.GetConfiguration(ctx, id)
				must(err)
				version := current.Version()
				current.Entry.Confidential = enabled
				_, err = catalog.SaveConfiguration(ctx, current.Entry, version, schema, &settings, current.Routes.Rules)
				must(err)
			}
			setMode(false)
			stale := connect.NewRequest(&api.CreateTaskRequest{ServiceId: id, Title: "secret", FormVersion: config.Form.Version, ExpectedConfidential: &entry.Confidential, IdempotencyKey: uuid.NewString()})
			authorize(stale.Header(), author)
			if _, err := controller.CreateTask(ctx, stale); connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("stale privacy notice: %v", err)
			}
			ordinary, err := submit()
			must(err)
			if ordinary.Confidential {
				t.Fatal("new request still confidential")
			}
			checkHiddenCard := func() {
				if _, err := store.GetInQueue(ctx, first, code, task.UUID); !errors.Is(err, gorm.ErrRecordNotFound) {
					t.Fatalf("private request exposed: %v", err)
				}
				checkContent(store.GetInQueue(ctx, first, code, ordinary.UUID))
			}
			checkHiddenCard()
			setMode(true)
			checkHiddenCard()
			protected, err := submit()
			must(err)
			if !protected.Confidential {
				t.Fatal("new request should be confidential")
			}
		}
	}

	var leaked int
	if err := db.Raw(`SELECT count(*) FROM inbox_outbox o JOIN task_events e ON o.event_key='task:'||e.id JOIN tasks t ON e.task_id=t.id WHERE t.confidential`).Scan(&leaked).Error; err != nil || leaked != 0 {
		t.Fatal("confidential notifications", leaked, err)
	}
}

func TestAllQueuesVisibilityAndPaging(t *testing.T) {
	db := taskAccessDB(t)
	viewer := uuid.NewString()
	svc := service.NewTaskService(storage.NewTaskStorage(db), time.UTC, nil)
	for i, code := range []string{"older", "newer", "private"} {
		if err := db.Exec("INSERT INTO queues(code,name,active) VALUES (?,?,?)", code, code, i != 0).Error; err != nil {
			t.Fatal(err)
		}
		if code != "private" {
			if err := db.Create(&models.QueueViewAccess{QueueCode: code, UserUUID: viewer}).Error; err != nil {
				t.Fatal(err)
			}
		}
		task := models.Task{Title: code, Number: code, QueueID: &code, AuthorID: uuid.NewString(), RoutingOutcome: models.RouteMatched, CreatedAt: time.Now().Add(time.Duration(i) * time.Minute)}
		if err := db.Create(&task).Error; err != nil {
			t.Fatal(err)
		}
	}
	filter := models.TaskListFilter{AllQueues: true}
	page, next, err := svc.ListQueue(t.Context(), viewer, "", filter, nil, 1)
	if err != nil || len(page) != 1 || page[0].QueueCode != "newer" || next == nil {
		t.Fatalf("first page %v: %v", page, err)
	}
	page, next, err = svc.ListQueue(t.Context(), viewer, "", filter, next, 1)
	if err != nil || len(page) != 1 || page[0].QueueCode != "older" || next != nil {
		t.Fatalf("second page %v: %v", page, err)
	}
	active := false
	filter.QueueActive = &active
	page, _, err = svc.ListQueue(t.Context(), viewer, "", filter, nil, 10)
	if err != nil || len(page) != 1 || page[0].QueueCode != "older" {
		t.Fatalf("inactive queues %v: %v", page, err)
	}
}
