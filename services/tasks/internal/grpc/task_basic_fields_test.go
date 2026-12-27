package grpc

import (
	"errors"
	"strings"
	"testing"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestBasicFieldsRegistration(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := models.Direction{Code: "basic", Name: "Услуги"}
	must(db.Create(&dir).Error)
	must(db.Create(&models.Queue{DirectionID: &dir.ID, Code: "basic", Name: "Очередь", Active: true}).Error)
	status := models.Status{Code: "basic", Name: "Новая"}
	priority := models.Priority{Code: "basic", Name: "Низкий"}
	must(db.Create(&status).Error)
	must(db.Create(&priority).Error)
	defaults := &models.ServiceSettings{InitialStatusID: status.ID, DefaultPriorityID: priority.ID}
	routes := []models.ServiceRouteRule{{QueueID: "basic", Active: true}}
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	tasks := service.NewTaskService(storage.NewTaskStorage(db), time.UTC, nil)
	entry := models.Service{DirectionID: dir.ID, Name: "Ремонт", Code: "repair", Active: true}
	form := &entity.ServiceFormSchema{}
	id, err := catalog.SaveConfiguration(ctx, entry, "", form, defaults, routes)
	must(err)
	author := uuid.NewString()
	create := func(in service.TaskRegistration) (models.Task, error) {
		in.ServiceID = id
		if in.IdempotencyKey == "" {
			in.IdempotencyKey = uuid.NewString()
		}
		return tasks.Create(ctx, in, author, "")
	}
	old, err := create(service.TaskRegistration{Title: "Как раньше"})
	must(err)
	if old.Title != "Как раньше" {
		t.Fatal("manual title changed")
	}
	if _, err := create(service.TaskRegistration{}); !errors.Is(err, service.ErrInvalidTask) {
		t.Fatal("accepted empty manual title", err)
	}
	config, _, err := catalog.GetConfiguration(ctx, id)
	must(err)
	form.Basic = &entity.TaskBasicFields{TitleMode: entity.TaskTitleMode_TASK_TITLE_MODE_SERVICE, DescriptionHidden: true}
	config.Entry.DescriptionRequired = true
	if _, err := catalog.SaveConfiguration(ctx, config.Entry, config.Version(), form, defaults, routes); !errors.Is(err, service.ErrInvalidServiceForm) {
		t.Fatal("hidden required", err)
	}
	config.Entry.DescriptionRequired = false
	_, err = catalog.SaveConfiguration(ctx, config.Entry, config.Version(), form, defaults, routes)
	must(err)
	config, form, err = catalog.GetConfiguration(ctx, id)
	must(err)
	version := config.Form.Version
	if !form.Basic.GetDescriptionHidden() || version == 0 {
		t.Fatal("basic fields did not round-trip")
	}
	if _, err := create(service.TaskRegistration{Title: "old"}); !errors.Is(err, storage.ErrTaskFormChanged) {
		t.Fatal("stale form", err)
	}
	if _, err := create(service.TaskRegistration{FormVersion: version, Description: "injected"}); !errors.Is(err, service.ErrInvalidTask) {
		t.Fatal("hidden description", err)
	}
	request := service.TaskRegistration{FormVersion: version, Title: "Подмена", IdempotencyKey: uuid.NewString()}
	auto, err := create(request)
	must(err)
	if auto.Title != entry.Name {
		t.Fatal(auto.Title)
	}
	form.Basic = &entity.TaskBasicFields{TitleMode: entity.TaskTitleMode_TASK_TITLE_MODE_TEMPLATE, DescriptionLabel: "Что сломалось?", DescriptionHint: "Опишите проблему", TitleParts: []*entity.TaskTitlePart{
		{Text: "Ремонт"}, {FieldCode: "equipment"}, {Text: "в кабинете"}, {FieldCode: "room"},
	}}
	form.Fields = []*entity.FormField{
		{Code: "equipment", Name: "Устройство", Type: entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE, Settings: &entity.FormField_Choice{Choice: &entity.FormChoiceSettings{Options: []*entity.FormChoiceOption{{Code: "printer", Name: "принтера"}, {Code: "pc", Name: "ПК"}}}}},
		{Code: "room", Name: "Номер", Type: entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT},
	}
	expected := config.Version()
	config.Entry.DescriptionRequired = true
	_, err = catalog.SaveConfiguration(ctx, config.Entry, expected, form, defaults, routes)
	must(err)
	retry, err := create(request)
	must(err)
	if retry.UUID != auto.UUID || retry.Title != entry.Name {
		t.Fatal("retry changed")
	}
	config, form, err = catalog.GetConfiguration(ctx, id)
	must(err)
	if form.Basic.DescriptionLabel != "Что сломалось?" {
		t.Fatal("label lost")
	}
	answers, _ := structpb.NewStruct(map[string]any{"equipment": "printer", "room": " 205\n А "})
	next := service.TaskRegistration{FormVersion: config.Form.Version, ExtraFields: answers}
	if _, err := create(next); !errors.Is(err, storage.ErrDescriptionRequired) {
		t.Fatal("description required", err)
	}
	next.Description = "Нет печати"
	task, err := create(next)
	must(err)
	if task.Title != "Ремонт принтера в кабинете 205 А" {
		t.Fatal(task.Title)
	}
	answers.Fields["room"] = structpb.NewStringValue(strings.Repeat("Б", 160))
	task, err = create(next)
	must(err)
	if len([]rune(task.Title)) != 150 || !strings.HasSuffix(task.Title, "…") {
		t.Fatal(task.Title)
	}
	form.Fields = form.Fields[:1]
	if _, err := catalog.SaveConfiguration(ctx, config.Entry, config.Version(), form, defaults, routes); !errors.Is(err, service.ErrInvalidServiceForm) {
		t.Fatal("deleted field", err)
	}
}
