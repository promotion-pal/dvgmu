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
	must(db.Exec("INSERT INTO review_queue_settings VALUES (1,'triage')").Error)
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
		must(db.Create(&models.Queue{Code: code, Name: code, Active: true}).Error)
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
		id, err := catalog.SaveConfiguration(ctx, entry, "", form, &settings, nil)
		must(err)
		config, _, err := catalog.GetConfiguration(ctx, id)
		must(err)
		if !config.Entry.Confidential {
			t.Fatal("missing confidentiality flag")
		}
		submit := func() (models.Task, error) {
			return tasks.Create(ctx, service.TaskRegistration{ServiceID: id, FormVersion: config.Form.Version, Title: "secret title", Description: "secret body", ExtraFields: files, IdempotencyKey: uuid.NewString()}, author, "")
		}
		if _, err := submit(); !errors.Is(err, storage.ErrTaskServiceUnavailable) {
			t.Fatalf("triage fallback: %v", err)
		}
		version := config.Version()
		config.Entry.Confidential = false // simulate an older client omitting this field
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
	}
}

func TestProtectExistingRequests(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := models.Direction{Code: "support", Name: "Support"}
	must(db.Create(&dir).Error)
	code := "support"
	viewer, author := uuid.NewString(), uuid.NewString()
	must(db.Create(&models.Queue{Code: code, Name: code, Active: true}).Error)
	must(db.Create(&models.QueueViewAccess{QueueCode: code, UserUUID: viewer}).Error)
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	store := storage.NewTaskStorage(db)
	var cards []models.Task
	for _, name := range []string{"private", "ordinary"} {
		id, err := catalog.SaveConfiguration(ctx, models.Service{DirectionID: dir.ID, Code: name, Name: name, Active: true}, "", &entity.ServiceFormSchema{}, nil, nil)
		must(err)
		task := models.Task{Number: name, Title: name, Description: "message", ServiceID: &id, DirectionID: &dir.ID, AuthorID: author, QueueID: &code, RoutingOutcome: models.RouteMatched}
		must(db.Create(&task).Error)
		cards = append(cards, task)
		_, err = store.GetInQueue(ctx, viewer, code, task.UUID)
		must(err)
	}
	config, form, err := catalog.GetConfiguration(ctx, *cards[0].ServiceID)
	must(err)
	version := config.Version()
	config.Entry.Confidential = true
	_, err = catalog.SaveConfiguration(ctx, config.Entry, version, form, nil, nil)
	must(err)
	if _, err := store.GetInQueue(ctx, viewer, code, cards[0].UUID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("old card still visible: %v", err)
	}
	own, err := store.GetMine(ctx, author, cards[0].UUID)
	must(err)
	if own.Description != "message" {
		t.Fatal("lost original content")
	}
	visible, err := store.ListQueue(ctx, viewer, code, models.TaskListFilter{}, nil, 10)
	must(err)
	if len(visible) != 1 || visible[0].UUID != cards[1].UUID {
		t.Fatal("incorrect mixed queue")
	}
}
