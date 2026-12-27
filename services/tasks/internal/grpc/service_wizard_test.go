package grpc

import (
	"log/slog"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
)

func TestServiceWizardAtomicSave(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	catalog := NewCatalogController(service.NewCatalogService(storage.NewServiceStorage(db), nil), slog.Default())
	dir := models.Direction{Code: "wizard", Name: "Услуги"}
	a := models.Status{Code: "open", Name: "Открыта"}
	b := models.Status{Code: "doing", Name: "Выполняется"}
	c := models.Status{Code: "closed", Name: "Закрыта", Terminal: true}
	priority := models.Priority{Code: "usual", Name: "Обычная"}
	for _, entry := range []any{&dir, &a, &b, &c, &priority} {
		if err := db.Create(entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	req := &api.SaveServiceConfigurationRequest{
		Service:  &entity.Service{Name: "Настройка", Code: "wizard", DirectionId: dir.ID, Active: proto.Bool(false)},
		Form:     &entity.ServiceFormSchema{},
		Settings: &api.ServiceSettings{InitialStatusId: a.ID, DefaultPriorityId: priority.ID},
		Processing: &api.ServiceProcessing{
			Start:             &api.StartTaskTransition{FromStatusId: a.ID, ToStatusId: b.ID},
			Complete:          &api.CompleteTaskTransition{FromStatusId: b.ID, ToStatusId: a.ID},
			CompletionMinutes: 1440, WarningHours: 4, NotifyOverdue: true,
		},
	}
	save := func() (*connect.Response[api.SaveServiceConfigurationResponse], error) {
		return catalog.SaveServiceConfiguration(ctx, connect.NewRequest(req))
	}
	if _, err := save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("expected invalid terminal status, got %v", err)
	}
	var count int64
	if err := db.Model(&models.Service{}).Where("code=?", req.Service.Code).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("partial service", count, err)
	}
	req.Processing.Complete.ToStatusId = c.ID
	req.Service.Active = proto.Bool(true)
	if _, err := save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("activation without queue: %v", err)
	}
	req.Service.Active = proto.Bool(false)
	result, err := save()
	if err != nil {
		t.Fatal(err)
	}
	read := func() *api.GetServiceConfigurationResponse {
		res, err := catalog.GetServiceConfiguration(ctx, connect.NewRequest(&api.GetServiceConfigurationRequest{ServiceId: result.Msg.ServiceId}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	first := read()
	if first.Service.GetActive() || !proto.Equal(req.Processing, first.Processing) {
		t.Fatal(first)
	}
	req.Service, req.ExpectedVersion = first.Service, first.Version
	req.Processing.CompletionMinutes = 60
	if _, err := save(); err != nil {
		t.Fatal(err)
	}
	if _, err := save(); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("expected conflict, got %v", err)
	}
	req.ExpectedVersion = read().Version
	req.Processing = nil
	req.Service.Name = "Переименована"
	if _, err := save(); err != nil {
		t.Fatal(err)
	}
	final := read()
	req.ExpectedVersion = final.Version
	req.Service.Active = proto.Bool(true)
	if _, err := save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("draft activation without queue: %v", err)
	}
	req.Service = &entity.Service{Name: "Этапы", Code: "with-stages", DirectionId: dir.ID, Active: proto.Bool(true)}
	req.ExpectedVersion = ""
	req.InitialStages = workflowStageMessages([]models.WorkflowStage{
		{Code: "start", Name: "Проверка", QueueCode: "desk", StatusID: a.ID, Actions: []models.WorkflowAction{{Code: "go", Name: "Передать", NextStageCode: "finish"}}},
		{Code: "finish", Name: "Обработка", QueueCode: "desk", StatusID: b.ID, Actions: []models.WorkflowAction{{Code: "close", Name: "Закрыть", CloseStatusID: c.ID}}},
	})
	if _, err := save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("stage with unknown queue: %v", err)
	}
	if err := db.Create(&models.Queue{DirectionID: &dir.ID, Code: "desk", Name: "Служба"}).Error; err != nil {
		t.Fatal(err)
	}
	result, err = save()
	if err != nil {
		t.Fatalf("stage creation after rollback: %v", err)
	}
	created := read()
	if !created.Service.GetActive() || len(created.StageNames) != 2 || len(created.Routes) != 0 {
		t.Fatal(created)
	}
	if final.Processing.CompletionMinutes != 60 || !proto.Equal(final.Processing.Complete, first.Processing.Complete) {
		t.Fatal("settings lost", final)
	}
}
