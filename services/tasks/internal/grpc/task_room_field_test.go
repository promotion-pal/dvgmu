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
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestRoomFormRegistration(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := models.Direction{Code: "support", Name: "Поддержка"}
	status := models.Status{Code: "new", Name: "Новая"}
	priority := models.Priority{Code: "usual", Name: "Обычная"}
	for _, v := range []any{&dir, &status, &priority, &models.Queue{DirectionID: &dir.ID, Code: "support", Name: "Поддержка", Active: true}} {
		must(db.Create(v).Error)
	}
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), catalogRooms{})
	settings := service.NewServiceSettingsService(storage.NewServiceSettingsStorage(db), catalogRooms{})
	tasks := service.NewTaskService(storage.NewTaskStorage(db), time.UTC, catalogRooms{})
	entry := models.Service{DirectionID: dir.ID, Code: "support", Name: "Помощь", Active: true}
	form := &entity.ServiceFormSchema{Fields: []*entity.FormField{{Code: "where", Name: "Аудитория", Type: entity.FormFieldType_FORM_FIELD_TYPE_ROOM, Required: proto.Bool(true)}},
		Basic: &entity.TaskBasicFields{TitleMode: entity.TaskTitleMode_TASK_TITLE_MODE_TEMPLATE, TitleParts: []*entity.TaskTitlePart{{FieldCode: "where"}}}}
	defaults := &models.ServiceSettings{InitialStatusID: status.ID, DefaultPriorityID: priority.ID}
	routes := []models.ServiceRouteRule{{QueueID: "support", Active: true}}
	id, err := catalog.SaveConfiguration(ctx, entry, "", form, defaults, routes)
	must(err)
	visible := func(room string, want bool) {
		t.Helper()
		list, _, _, err := catalog.ListRequestServices(ctx, room, 0, 100)
		must(err)
		for _, s := range list {
			if s.ID == id {
				if !want {
					t.Fatal("unexpected service", room)
				}
				return
			}
		}
		if want {
			t.Fatal("service missing", room)
		}
	}
	visible("", true)
	visible("101", true)
	author := uuid.NewString()
	submit := func(room string, extra *structpb.Struct) (models.Task, error) {
		config, _, err := catalog.GetConfiguration(ctx, id)
		must(err)
		return tasks.Create(ctx, service.TaskRegistration{ServiceID: id, FormVersion: config.Form.Version, RoomID: room, Title: "title", ExtraFields: extra, IdempotencyKey: uuid.NewString()}, author, "")
	}
	if _, err := submit("", nil); !errors.Is(err, storage.ErrTaskRoomRequired) {
		t.Fatal(err)
	}
	if _, err := submit("absent", nil); !errors.Is(err, service.ErrCatalogRoomUnavailable) {
		t.Fatal(err)
	}
	spoofed, err := structpb.NewStruct(map[string]any{"where": "Не из справочника"})
	must(err)
	if _, err := submit("101", spoofed); !errors.Is(err, service.ErrInvalidTask) {
		t.Fatal("accepted duplicate room", err)
	}
	task, err := submit("101", nil)
	must(err)
	if task.RoomID != "101" || task.RoomName != "Аудитория 101" || task.Title != task.RoomName {
		t.Fatalf("incorrect room snapshot %q %q", task.RoomName, task.Title)
	}
	save := func(f *entity.ServiceFormSchema) error {
		c, _, err := catalog.GetConfiguration(ctx, id)
		must(err)
		_, err = catalog.SaveConfiguration(ctx, c.Entry, c.Version(), f, defaults, routes)
		return err
	}
	dup := proto.CloneOf(form)
	dup.Fields = append(dup.Fields, &entity.FormField{Type: entity.FormFieldType_FORM_FIELD_TYPE_ROOM, Code: "room2", Name: "Другое"})
	if err := save(dup); !errors.Is(err, service.ErrInvalidServiceForm) {
		t.Fatal("duplicate field", err)
	}
	form.Fields[0].Required = proto.Bool(false)
	must(save(form))
	_, err = submit("", nil)
	must(err)
	_, err = settings.UpdateRooms(ctx, id, models.ServiceRoomSelected, []string{"101"})
	must(err)
	if _, err := submit("", nil); !errors.Is(err, storage.ErrTaskRoomRequired) {
		t.Fatal("bypassed room requirement", err)
	}
	if _, err := submit("another", nil); !errors.Is(err, storage.ErrTaskRoomNotAllowed) {
		t.Fatal("bypassed room restriction", err)
	}
	controller := NewServiceFormController(service.NewServiceFormService(storage.NewServiceFormStorage(db)), slog.Default())
	result, err := controller.GetServiceForm(ctx, connect.NewRequest(&api.GetServiceFormRequest{ServiceId: id}))
	must(err)
	policy := result.Msg.RoomPolicy
	if policy.GetMode() != api.ServiceRoomMode_SERVICE_ROOM_MODE_SELECTED || len(policy.Rooms) != 1 || policy.Rooms[0].Id != "101" {
		t.Fatal(policy)
	}
	visible("", true)
	must(save(&entity.ServiceFormSchema{}))
	visible("", false)
	visible("101", true)
	_, err = settings.UpdateRooms(ctx, id, models.ServiceRoomNone, nil)
	must(err)
	visible("101", false)
	if _, err := submit("101", nil); !errors.Is(err, storage.ErrTaskRoomNotAllowed) {
		t.Fatal("unexpected room", err)
	}
}
