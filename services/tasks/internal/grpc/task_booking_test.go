package grpc

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	rooms "fesmu/contract/facilities/service"
	rc "fesmu/contract/roomcalendar"
	"fesmu/contract/tasks/entity"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

type bookingRooms struct {
	catalogRooms
	typ string
}

func (b bookingRooms) FindActiveRooms(context.Context, []string) ([]*rooms.RoomRecord, error) {
	return []*rooms.RoomRecord{{Room: &rooms.Room{Id: "101", TypeCode: &b.typ, Name: "Зал", Equipment: []string{"Экран"}, Profile: &rooms.RoomProfile{Bookable: proto.Bool(true)}}}}, nil
}

func TestBookingWorkflow(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dir := models.Direction{Code: "rooms", Name: "Бронирование"}
	must(db.Create(&dir).Error)
	for _, code := range []string{"it", "office"} {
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
	must(db.Create(&models.QueueViewAccess{QueueCode: "office", UserUUID: dispatcher}).Error)

	catalog := service.NewCatalogService(storage.NewServiceStorage(db), bookingRooms{})
	store := storage.NewTaskStorage(db)
	day := time.Now().UTC().AddDate(0, 0, 3).Format(time.DateOnly)
	mux := http.NewServeMux()
	rc.Handle(mux, rc.Published, "test", func(ctx context.Context, in rc.Request) ([]rc.Slot, error) {
		return []rc.Slot{{Room: "101", Date: day, Start: 540, End: 600}}, nil
	})
	server := httptest.NewServer(mux)
	defer server.Close()
	store.ConfigureCalendar(server.URL, "test")
	portal := http.NewServeMux()
	store.MountCalendar(portal)
	callback := httptest.NewServer(portal)
	defer callback.Close()
	scheduler := rc.Client{URL: callback.URL, Token: "test"}
	svc := service.NewTaskService(store, time.UTC, bookingRooms{typ: "lecture"})
	stages := []models.WorkflowStage{
		{Code: "review", Name: "Рассмотрение", QueueCode: "it", StatusID: first, ExecutorGroupIDs: []int64{7}, Actions: []models.WorkflowAction{{Code: "approve", Name: "Согласовать", NextStageCode: "office"}, {Code: "reject", Name: "Отказать", CloseStatusID: done, ConfirmBooking: proto.Bool(false)}}},
		{Code: "office", Name: "Оформление", QueueCode: "office", StatusID: second, Actions: []models.WorkflowAction{{Code: "confirm", Name: "Подтвердить", CloseStatusID: done, ConfirmBooking: proto.Bool(true)}}},
	}
	form := &entity.ServiceFormSchema{Fields: []*entity.FormField{
		{Code: "custom-room", Name: "Зал", RoomTypeCodes: []string{"conference", "lecture"}, Type: entity.FormFieldType_FORM_FIELD_TYPE_ROOM, Required: proto.Bool(true)},
		{Code: "custom-date", Name: "Дата", Type: entity.FormFieldType_FORM_FIELD_TYPE_DATE, Required: proto.Bool(true)},
		{Code: "custom-start", Name: "Начало", Type: entity.FormFieldType_FORM_FIELD_TYPE_TIME, Required: proto.Bool(true)},
		{Code: "custom-end", Name: "Конец", Type: entity.FormFieldType_FORM_FIELD_TYPE_TIME, Required: proto.Bool(true), AfterTimeField: "custom-start"},
		{Code: "custom-equipment", Name: "Оборудование", Type: entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE, Settings: &entity.FormField_Choice{Choice: &entity.FormChoiceSettings{Options: []*entity.FormChoiceOption{{Code: "screen", Name: "Экран"}, {Code: "pc", Name: "ПК"}}}}},
	}}
	ordinary := []models.WorkflowStage{stages[0], stages[1]}
	for i := range ordinary {
		ordinary[i].Actions = append([]models.WorkflowAction(nil), ordinary[i].Actions...)
		for j := range ordinary[i].Actions {
			ordinary[i].Actions[j].ConfirmBooking = nil
		}
	}
	plainID, err := catalog.SaveWithProcessing(ctx, models.Service{DirectionID: dir.ID, Code: "ordinary", Name: "Обычная", Active: true}, "", form, &models.ServiceSettings{InitialStatusID: first, DefaultPriorityID: priority.ID}, nil, nil, ordinary, nil)
	must(err)
	_, plain, err := catalog.GetConfiguration(ctx, plainID)
	must(err)
	if plain.Booking != nil {
		t.Fatal("ordinary route enabled booking")
	}
	id, err := catalog.SaveWithProcessing(ctx, models.Service{DirectionID: dir.ID, Code: "hall", Name: "Зал", Active: true}, "", form, &models.ServiceSettings{InitialStatusID: first, DefaultPriorityID: priority.ID}, nil, nil, stages, nil)
	must(err)
	cfg, saved, err := catalog.GetConfiguration(ctx, id)
	must(err)
	if saved.GetBooking().GetEnd() != "custom-end" || saved.GetBooking().GetEquipment() != "custom-equipment" {
		t.Fatal("missing inferred booking fields")
	}
	submit := func(svc *service.TaskService, start string) (models.Task, error) {
		extra, e := structpb.NewStruct(map[string]any{"custom-date": day, "custom-start": start, "custom-end": "11:00", "custom-equipment": []any{"screen"}})
		if e != nil {
			return models.Task{}, e
		}
		return svc.Create(ctx, service.TaskRegistration{ServiceID: id, FormVersion: cfg.Form.Version, RoomID: "101", Title: "Бронь", ExtraFields: extra, IdempotencyKey: uuid.NewString()}, author, "")
	}
	for _, typ := range []string{"", "office"} {
		_, err := submit(service.NewTaskService(store, time.UTC, bookingRooms{typ: typ}), "10:00")
		if !errors.Is(err, storage.ErrTaskRoomNotAllowed) {
			t.Fatalf("room type %q: %v", typ, err)
		}
	}
	act := func(task models.Task, action string) {
		t.Helper()
		_, e := svc.AssignTask(ctx, dispatcher, task.UUID, manager, task.Version, false, "", func(context.Context, string) error { return nil })
		must(e)
		_, e = svc.ExecuteWorkflowAction(ctx, manager, task.UUID, action, "Решение", task.Version+1)
		must(e)
	}
	check := func(count int, pending bool) {
		t.Helper()
		slots, err := scheduler.Call(ctx, rc.Bookings, rc.Request{Guard: true, Rooms: []string{"101"}, From: day, To: day})
		must(err)
		if len(slots) != count || (count == 1 && (slots[0].Start != 600 || slots[0].End != 660 || slots[0].Pending != pending || slots[0].Date != day)) {
			t.Fatal("wrong schedule snapshot", slots)
		}
		cal, e := svc.RoomCalendar(ctx, "101", day)
		must(e)
		if len(cal.Occupied) != count+1 {
			t.Fatal(cal)
		}
		for _, slot := range cal.Occupied {
			if slot.Start == 600 && slot.Pending != pending {
				t.Fatal(slot)
			}
		}
	}
	if _, e := submit(svc, "09:30"); !errors.Is(e, storage.ErrBookingTaken) {
		t.Fatal("lesson", e)
	}
	// taskAccessDB keeps the schema on a single connection. Race a second session
	// against it so the two submissions run in separate transactions.
	var schema string
	must(db.Raw("SELECT current_schema()").Scan(&schema).Error)
	secondDB, err := gorm.Open(postgres.Open(os.Getenv("TASKS_TEST_DSN")), &gorm.Config{})
	must(err)
	pool, err := secondDB.DB()
	must(err)
	defer pool.Close()
	pool.SetMaxOpenConns(1)
	must(secondDB.Exec("SET search_path TO " + schema).Error)
	otherStore := storage.NewTaskStorage(secondDB)
	otherStore.ConfigureCalendar(server.URL, "test")
	other := service.NewTaskService(otherStore, time.UTC, bookingRooms{typ: "conference"})
	type attempt struct {
		task models.Task
		err  error
	}
	results := make(chan attempt, 2)
	for _, client := range []*service.TaskService{svc, other} {
		go func() { task, err := submit(client, "10:00"); results <- attempt{task, err} }()
	}
	a, b := <-results, <-results
	if a.err != nil {
		a, b = b, a
	}
	must(a.err)
	if !errors.Is(b.err, storage.ErrBookingTaken) {
		t.Fatal("concurrent reservation", b.err)
	}
	task := a.task
	check(1, true)
	if _, e := submit(svc, "10:30"); !errors.Is(e, storage.ErrBookingTaken) {
		t.Fatal("pending", e)
	}
	act(task, "reject")
	check(0, false)
	task, err = submit(svc, "10:00")
	must(err)
	act(task, "approve")
	check(1, true)
	var next models.Task
	must(db.Take(&next, task.ID).Error)
	if *next.QueueID != "office" {
		t.Fatal(next.QueueID)
	}
	act(next, "confirm")
	check(1, false)
	if _, e := submit(svc, "10:30"); !errors.Is(e, storage.ErrBookingTaken) {
		t.Fatal("confirmed", e)
	}
	var n int64
	must(db.Model(&models.Task{}).Count(&n).Error)
	if n != 2 {
		t.Fatal("conflicts left tasks", n)
	}
}
