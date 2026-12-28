package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	files "fesmu/contract/file/service"
	"fesmu/contract/file/service/serviceconnect"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestAutomaticTaskPDFRequiresSource(t *testing.T) {
	s := DocumentTemplates{}
	field := &api.DocumentField{Name: "code", Label: "Код", Type: "text", Required: true, Example: structpb.NewStringValue("пример")}
	d := &api.DocumentDraft{Fields: []*api.DocumentField{field}, AutoPdfServiceIds: []int64{3}}
	for _, key := range []string{"", "order.copies", "registry.number", "task.field"} {
		field.SourceKey = key
		if err := s.validateTaskPDF(t.Context(), d, []int64{3}); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("%s: %v", key, err)
		}
	}
	field.SourceKey = ""
	field.DefaultValue = structpb.NewStringValue("по умолчанию")
	if err := s.validateTaskPDF(t.Context(), d, []int64{3}); err != nil {
		t.Fatal(err)
	}
	if err := s.validateTaskPDF(t.Context(), d, []int64{4}); err == nil {
		t.Fatal("unlinked service")
	}
	d.AutoPdfServiceIds = nil
	field.SourceKey = "task.field"
	if err := s.validateTaskPDF(t.Context(), d, nil); err != nil {
		t.Fatalf("cannot publish removal of the last service: %v", err)
	}
}

func taskPDFTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("TASKS_TEST_DSN")
	if dsn == "" {
		t.Skip("set TASKS_TEST_DSN to a test PostgreSQL database")
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	must(err)
	pool, err := db.DB()
	must(err)
	t.Cleanup(func() { pool.Close() })
	tx := db.Begin()
	t.Cleanup(func() { tx.Rollback() })
	name := "pdf_" + uuid.NewString()[:8]
	must(tx.Exec("CREATE SCHEMA " + name + "; SET LOCAL search_path TO " + name).Error)
	migrations, err := tasks.MigrationsFS.ReadDir("db/migrations/task")
	must(err)
	for _, file := range migrations {
		raw, err := tasks.MigrationsFS.ReadFile("db/migrations/task/" + file.Name())
		must(err)
		up, _, _ := strings.Cut(string(raw), "-- +goose Down")
		must(tx.Exec(up).Error)
	}
	return tx
}

func TestTaskPDFPublicationAndFormVersion(t *testing.T) {
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	tx := taskPDFTestDB(t)
	ctx := t.Context()
	svc := models.Service{Code: "studio", Name: "Студия", DirectionID: 1}
	must(tx.Create(&svc).Error)
	schema := documentTestForm()
	saveForm := func(v int64) {
		raw, err := protojson.Marshal(schema)
		must(err)
		must(tx.Create(&models.ServiceFormVersion{ServiceID: svc.ID, Version: v, Schema: string(raw)}).Error)
	}
	schema.Fields[0].Required = proto.Bool(true)
	schema.Fields[6].Required = proto.Bool(true)
	saveForm(1)
	schema.Fields[0].Type = entity.FormFieldType_FORM_FIELD_TYPE_NUMBER
	schema.Fields[6].GetChoice().Options[0].Name = "Новое название"
	schema.Fields = append(schema.Fields, &entity.FormField{Code: "room", Type: entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT})
	saveForm(2)
	docs := make(chan []*files.RenderField, 3)
	handler := connect.NewUnaryHandler(serviceconnect.FilesServiceRenderDocumentProcedure, func(_ context.Context, req *connect.Request[files.RenderDocumentRequest]) (*connect.Response[files.RenderDocumentResponse], error) {
		if !req.Msg.ValidateOnly {
			docs <- req.Msg.Fields
		}
		return connect.NewResponse(&files.RenderDocumentResponse{Content: []byte("%PDF-ticket")}), nil
	})
	server := httptest.NewServer(handler)
	defer server.Close()
	t.Setenv("PACKAGE_FILES", server.URL)
	t.Setenv("DOCUMENT_RENDER_TOKEN", "test")
	templates := DocumentTemplates{storage.DocumentTemplates{DB: tx}}
	task := models.Task{
		Number: "REQ-2026-00001", Title: "Бронь", ServiceID: &svc.ID, FormVersion: proto.Int64(1),
		ExtraFields: `{"planet":"red","visitor":"42"}`, Result: proto.String("Бронь"),
	}
	must(tx.Create(&task).Error)
	field := func(key string) *api.DocumentField {
		return &api.DocumentField{Name: key, Label: key, Type: "text", SourceKey: "task.field", TaskFields: map[string]string{fmt.Sprint(svc.ID): key}, Required: true}
	}
	room := field("room")
	room.Required = false
	room.DefaultValue = structpb.NewStringValue("Общий зал")
	d := &api.DocumentDraft{Title: "Талон", Html: "{{planet}} {{code}} {{room}}", Fields: []*api.DocumentField{field("planet"), field("code"), room}, AutoPdfServiceIds: []int64{svc.ID}}
	d.Fields[1].TaskFields[fmt.Sprint(svc.ID)] = "@result"
	m, err := templates.Save(ctx, &api.DocumentTemplate{Draft: d, Services: &api.DocumentTemplateServices{ServiceIds: []int64{svc.ID}}})
	must(err)
	renderer := TaskPDFRenderer{}
	if _, pdf, err := renderer.Render(ctx, tx, task); err != nil || pdf != nil {
		t.Fatalf("draft: %v, %s", err, pdf)
	}
	m, err = templates.Publish(ctx, m.Id, m.Revision, "test")
	must(err)
	m.Draft.AutoPdfServiceIds = nil
	_, err = templates.Save(ctx, m)
	must(err)
	version, pdf, err := renderer.Render(ctx, tx, task)
	must(err)
	if version != m.Versions[0].Id || string(pdf) != "%PDF-ticket" {
		t.Fatalf("%d %s", version, pdf)
	}
	rendered := <-docs
	if len(rendered) != 3 || rendered[0].Value != "Марс" || rendered[1].Value != "Бронь" || rendered[2].Value != "Общий зал" {
		t.Fatalf("incorrect historical values: %v", rendered)
	}
	validTask := task
	task.ExtraFields = "{}"
	if _, _, err := renderer.Render(ctx, tx, task); !errors.Is(err, ErrTaskPDF) {
		t.Fatalf("required answer: %v", err)
	}

	d.Html = "{{visitor}}"
	d.AutoPdfServiceIds = []int64{svc.ID}
	visitor := field("visitor")
	visitor.Type = "number"
	d.Fields = []*api.DocumentField{visitor}
	m, err = templates.Get(ctx, m.Id)
	must(err)
	save := func() {
		m.Draft = d
		m, err = templates.Save(ctx, m)
		must(err)
	}
	save()
	if _, err := templates.Publish(ctx, m.Id, m.Revision, "test"); connect.CodeOf(err) != connect.CodeInvalidArgument ||
		!strings.Contains(err.Error(), "для заявок со старой версией формы") {
		t.Fatalf("published without a default for open historical tasks: %v", err)
	}
	visitor.DefaultValue = structpb.NewNumberValue(0)
	visitor.Max = proto.Float64(100)
	save()
	m, err = templates.Publish(ctx, m.Id, m.Revision, "test")
	must(err)

	for _, tt := range []struct {
		formVersion   int64
		answers, want string
	}{
		{1, validTask.ExtraFields, "0"},
		{2, `{"visitor":17}`, "17"},
		{2, `{"visitor":101}`, "0"},
	} {
		validTask.FormVersion, validTask.ExtraFields = proto.Int64(tt.formVersion), tt.answers
		v, pdf, err := renderer.Render(ctx, tx, validTask)
		must(err)
		if v != m.Versions[0].Id || string(pdf) != "%PDF-ticket" {
			t.Fatalf("unexpected PDF from publication %d: %s", v, pdf)
		}
		if fields := <-docs; len(fields) != 1 || fields[0].Value != tt.want {
			t.Fatalf("form version %d, answers %s: want %s, got %v", tt.formVersion, tt.answers, tt.want, fields)
		}
	}

	visitor.Required = false
	visitor.DefaultValue = nil
	save()
	m, err = templates.Publish(ctx, m.Id, m.Revision, "test")
	must(err)
	_, _, err = renderer.Render(ctx, tx, validTask)
	must(err)
	if fields := <-docs; len(fields) != 1 || fields[0].Value != "" {
		t.Fatalf("optional value outside limits: %v", fields)
	}

	ids, err := templates.CertificateServiceIDs(ctx)
	must(err)
	if len(ids) == 0 {
		t.Fatal("no certificate services")
	}
	for _, id := range ids {
		var templateID int64
		must(tx.Raw("SELECT template_id FROM service_document_templates WHERE service_id=? AND draft", id).Scan(&templateID).Error)
		cert := &api.DocumentTemplate{}
		if templateID != 0 {
			cert, err = templates.Get(ctx, templateID)
			must(err)
		}
		cert.Services = &api.DocumentTemplateServices{ServiceIds: []int64{id}}
		cert.Draft = &api.DocumentDraft{Title: "Справка", Html: "<p>Справка</p>", AutoPdfServiceIds: []int64{id},
			Fields: []*api.DocumentField{
				{Name: "order_number", Label: "Номер приказа", Type: "text", Required: true},
				{Name: "order_date", Label: "Дата приказа", Type: "date", Required: true},
			},
		}
		cert, err = templates.Save(ctx, cert)
		must(err)
		if _, err := templates.Publish(ctx, cert.Id, cert.Revision, "test"); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "автоматическую выдачу PDF") {
			t.Fatalf("certificate service %d: %v", id, err)
		}
	}
}

func TestAssignedDocumentPreparation(t *testing.T) {
	tx := taskPDFTestDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	server := httptest.NewServer(connect.NewUnaryHandler(serviceconnect.FilesServiceRenderDocumentProcedure, func(_ context.Context, req *connect.Request[files.RenderDocumentRequest]) (*connect.Response[files.RenderDocumentResponse], error) {
		return connect.NewResponse(&files.RenderDocumentResponse{Content: []byte("%PDF-preview")}), nil
	}))
	defer server.Close()
	if endpoint := os.Getenv("TASKS_TEST_RENDER_URL"); endpoint != "" {
		t.Setenv("PACKAGE_FILES", endpoint)
	} else {
		t.Setenv("PACKAGE_FILES", server.URL)
	}
	t.Setenv("DOCUMENT_RENDER_TOKEN", "test")
	actor, author := uuid.NewString(), uuid.NewString()
	dir := models.Direction{Code: "prepare", Name: "Подготовка"}
	must(tx.Create(&dir).Error)
	svc := models.Service{Code: "prepare", Name: "Документ", DirectionID: dir.ID}
	must(tx.Create(&svc).Error)
	working, done := models.Status{Code: "prepare", Name: "В работе"}, models.Status{Code: "sent", Name: "Готово", Terminal: true}
	must(tx.Create(&working).Error)
	must(tx.Create(&done).Error)
	must(tx.Exec("INSERT INTO service_complete_transitions VALUES(?,?,?)", svc.ID, working.ID, done.ID).Error)
	must(tx.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionExecutor, UserUUID: actor}).Error)
	config, err := storage.NewServiceStorage(tx).GetConfiguration(ctx, svc.ID)
	must(err)
	if len(config.Warnings) > 0 {
		t.Fatal(config.Warnings)
	}
	task := models.Task{Title: "Заявка", Number: "REQ-1", AuthorID: author, AssigneeUUID: &actor, DirectionID: &dir.ID, ServiceID: &svc.ID, StatusID: &working.ID, ExtraFields: "{}"}
	must(tx.Create(&task).Error)
	ids := []int64{svc.ID}
	templates := DocumentTemplates{storage.DocumentTemplates{DB: tx}}
	draft := &api.DocumentDraft{Title: "Документ", Html: "{{code}} {{registration}}", Fields: []*api.DocumentField{{Name: "registration", Label: "Регистрация", Type: "text", Required: true, ExecutorInput: true}, {Name: "code", Label: "Номер", Type: "text", SourceKey: "order.task_number"}}, AutoPdfServiceIds: ids, PreparationServiceIds: ids}
	m, err := templates.Save(ctx, &api.DocumentTemplate{Draft: draft, Services: &api.DocumentTemplateServices{ServiceIds: ids}})
	must(err)
	m, err = templates.Publish(ctx, m.Id, m.Revision, "test")
	must(err)
	store := storage.NewTaskStorage(tx)
	service := NewTaskService(store, nil, nil)
	request := &api.PrepareTaskDocumentRequest{Uuid: task.UUID, ExpectedVersion: task.Version, TemplateVersion: m.Versions[0].Id, Preview: true}
	if _, err := service.PrepareDocument(ctx, author, request, TaskPDFRenderer{}); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("author: %v", err)
	}
	request.Preview = false
	request.SaveDraft = true
	request.Manual, _ = structpb.NewStruct(map[string]any{"registration": "A-1"})
	saved, err := service.PrepareDocument(ctx, actor, request, TaskPDFRenderer{})
	must(err)
	if _, err := service.PrepareDocument(ctx, actor, request, TaskPDFRenderer{}); !errors.Is(err, storage.ErrTaskVersionConflict) {
		t.Fatal("stale draft", err)
	}
	reopened, err := service.PrepareDocument(ctx, actor, &api.PrepareTaskDocumentRequest{Uuid: task.UUID, ExpectedVersion: task.Version}, TaskPDFRenderer{})
	must(err)
	if reopened.Document.Resolved.Fields["registration"].GetStringValue() != "A-1" {
		t.Fatal("draft lost")
	}
	request.Preview = true
	request.SaveDraft = false
	request.Revision = saved.Revision
	result, err := service.PrepareDocument(ctx, actor, request, TaskPDFRenderer{})
	must(err)
	if !bytes.HasPrefix(result.Document.Content, []byte("%PDF-")) || result.Document.Resolved.Fields["code"].GetStringValue() != task.Number {
		t.Fatal("incorrect preview")
	}
	if ok, err := store.HasResultPDF(ctx, author, task.UUID); ok || err != nil {
		t.Fatalf("premature issue: %v", err)
	}
	request.TemplateVersion++
	if _, err := service.PrepareDocument(ctx, actor, request, TaskPDFRenderer{}); !errors.Is(err, storage.ErrTaskVersionConflict) {
		t.Fatalf("stale template: %v", err)
	}
	store.SetResultRenderer(TaskPDFRenderer{}.Render)
	_, err = store.Complete(ctx, task.UUID, actor, task.Version, "Готово")
	must(err)
	ok, err := store.HasResultPDF(ctx, author, task.UUID)
	must(err)
	if !ok {
		t.Fatal("missing result")
	}
	delivered, err := store.MyResultPDF(ctx, author, task.UUID)
	must(err)
	if !bytes.Equal(delivered, result.Document.Content) {
		t.Fatal("issued PDF differs from preview")
	}
	t.Logf("verified preview and delivery: %d bytes", len(delivered))
}

func TestExecutorFieldsCannotOverrideAutomaticValues(t *testing.T) {
	f := &api.DocumentField{Name: "registration", Type: "text", Required: true, ExecutorInput: true}
	d := &api.DocumentDraft{Fields: []*api.DocumentField{f}, AutoPdfServiceIds: []int64{5}}
	s := DocumentTemplates{}
	if err := s.validateTaskPDF(t.Context(), d, []int64{5}); err == nil {
		t.Fatal("manual field without preparation")
	}
	d.PreparationServiceIds = []int64{5}
	if err := s.validateTaskPDF(t.Context(), d, []int64{5}); err != nil {
		t.Fatal(err)
	}
	values := &structpb.Struct{Fields: map[string]*structpb.Value{}}
	manual, _ := structpb.NewStruct(map[string]any{"registration": "A-1"})
	if err := applyExecutorValues(d.Fields, values, manual); err != nil {
		t.Fatal(err)
	}
	f.MdmKey = "first_name"
	if err := applyExecutorValues(d.Fields, values, manual); err == nil {
		t.Fatal("manual substitution of MDM field")
	}
	if err := s.validateTaskPDF(t.Context(), d, []int64{5}); err == nil {
		t.Fatal("mixed sources")
	}
}
