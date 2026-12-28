package grpc

import (
	"context"
	"fmt"
	"testing"
	"time"

	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	rooms "fesmu/contract/facilities/service"
	entity "fesmu/contract/tasks/entity"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/structpb"
)

type catalogRooms struct{}

func (catalogRooms) ListRooms(context.Context, string, int32) (*rooms.RoomFetchResponse, error) {
	return nil, fmt.Errorf("unexpected room listing")
}
func (catalogRooms) FindActiveRooms(context.Context, []string) ([]*rooms.RoomRecord, error) {
	return []*rooms.RoomRecord{{Room: &rooms.Room{Id: "101", Name: "Аудитория 101"}}}, nil
}

// ЗАЯВ-17: exercise the editor's save/read path and submission in a disposable
// schema. Test queues are illustrative, not production routing instructions.
func TestCatalogCategories(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	priorities := service.NewPriorityService(storage.NewPriorityStorage(db))
	var levels []models.Priority
	for i, name := range []string{"Низкий", "Средний", "Высокий", "Критичный / Блокер"} {
		p, err := priorities.Create(ctx, fmt.Sprintf("level-%d", i), name, int32(i))
		must(err)
		levels = append(levels, p)
	}
	status := models.Status{Code: "new", Name: "Новая"}
	must(db.Create(&status).Error)
	directory := catalogRooms{}
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), directory)
	settings := service.NewServiceSettingsService(storage.NewServiceSettingsStorage(db), directory)
	tasks := service.NewTaskService(storage.NewTaskStorage(db), time.UTC, directory)
	author := uuid.NewString()
	for _, group := range []struct {
		code, room string
		names      []string
	}{
		{"maintenance", "101", []string{"Уборка помещения", "Сантехника", "Электрика", "Ремонт мебели и дверей", "Климат и вентиляция", "Заказ воды и расходников", "Канцелярия", "Перестановка мебели и грузчики"}},
		{"it", "", []string{"Пропуск в здание или на парковку", "Ремонт компьютера или ноутбука", "Замена монитора, мышки или клавиатуры", "Установка и настройка программ", "Интернет и Wi-Fi", "Принтер, сканер и заправка картриджей", "Доступы и сброс паролей", "Настройка нового рабочего места"}},
	} {
		dir := models.Direction{Code: group.code, Name: group.code}
		must(db.Create(&dir).Error)
		must(db.Create(&models.Queue{DirectionID: &dir.ID, Code: group.code, Name: group.code, Active: true}).Error)
		for i, name := range group.names {
			t.Run(name, func(t *testing.T) {
				entry := models.Service{DirectionID: dir.ID, Code: fmt.Sprintf("%s-%d", group.code, i), Name: name, Active: true}
				form := &entity.ServiceFormSchema{Fields: []*entity.FormField{{
					Code: "materials", Name: "Материалы", Type: entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT,
					Settings: &entity.FormField_Attachment{Attachment: &entity.FormAttachmentSettings{AllowedMimeTypes: []string{"image/png"}, MaxFiles: 1, MaxFileSizeBytes: 1048576}},
				}}}
				defaults := &models.ServiceSettings{InitialStatusID: status.ID, DefaultPriorityID: levels[i%len(levels)].ID}
				id, err := catalog.SaveConfiguration(ctx, entry, "", form, defaults, []models.ServiceRouteRule{{QueueID: group.code, Active: true}})
				if err != nil {
					t.Fatal(err)
				}
				if group.room != "" {
					if _, err = settings.UpdateRooms(ctx, id, models.ServiceRoomAny, nil); err != nil {
						t.Fatal(err)
					}
				}
				for _, room := range []string{"", "101"} {
					entries, _, _, err := catalog.ListRequestServices(ctx, room, id-1, 1)
					if err != nil {
						t.Fatal(err)
					}
					visible := len(entries) > 0 && entries[0].ID == id
					if visible != (room == group.room) {
						t.Fatalf("room %q: unexpected visibility %v", room, visible)
					}
				}
				config, schema, err := catalog.GetConfiguration(ctx, id)
				if err != nil {
					t.Fatal(err)
				}
				if config.Entry.Name != name || len(schema.Fields) != 1 || schema.Fields[0].GetAttachment() == nil {
					t.Fatal("configuration did not round-trip")
				}
				fields, err := structpb.NewStruct(map[string]any{"materials": []any{map[string]any{"name": "photo.png", "content": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}}})
				if err != nil {
					t.Fatal(err)
				}
				task, err := tasks.Create(ctx, service.TaskRegistration{ServiceID: id, FormVersion: config.Form.Version, RoomID: group.room, Title: name, Description: "Проверка подачи", ExtraFields: fields, IdempotencyKey: uuid.NewString()}, author, "")
				if err != nil {
					t.Fatal(err)
				}
				if task.Number == "" || task.QueueID == nil || *task.QueueID != group.code ||
					task.StatusID == nil || *task.StatusID != status.ID ||
					task.PriorityID == nil || *task.PriorityID != defaults.DefaultPriorityID ||
					task.RoomID != group.room {
					t.Fatal("incorrect registration or routing")
				}
			})
		}
	}
}

func TestRequestCatalogIdentifiesCertificateOrders(t *testing.T) {
	db := taskAccessDB(t)
	catalog := storage.NewServiceStorage(db)
	ctx := access.WithApplicant(t.Context(), access.Applicant{ID: uuid.NewString(), IsStudent: true})
	entries, err := catalog.ListRequestServices(ctx, "", 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	found := map[string]bool{}
	for _, entry := range entries {
		if entry.CertificateJournal && entry.PublishedVersionID > 0 && entry.Paper && entry.Electronic {
			found[entry.Code] = true
		}
	}
	if !found["study-certificate"] || !found["enrollment-certificate"] {
		t.Fatalf("missing published certificates: %v", found)
	}
	entries, err = catalog.ListRequestServices(t.Context(), "", 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.CertificateJournal {
			t.Fatalf("student-only service visible without applicant: %v", entry)
		}
	}
}
