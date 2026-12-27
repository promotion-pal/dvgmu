package grpc

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	files "fesmu/contract/file/service"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

type journalRenderer struct {
	fileconnect.UnimplementedFilesServiceHandler
}

func (journalRenderer) RenderDocument(context.Context, *connect.Request[files.RenderDocumentRequest]) (*connect.Response[files.RenderDocumentResponse], error) {
	return connect.NewResponse(&files.RenderDocumentResponse{}), nil
}

func TestJournalBinding(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	mux := http.NewServeMux()
	mux.Handle(fileconnect.NewFilesServiceHandler(journalRenderer{}))
	srv := httptest.NewServer(mux)
	defer srv.Close()
	t.Setenv("DOCUMENT_RENDER_TOKEN", "renderer")
	t.Setenv("PACKAGE_FILES", srv.URL)
	var id int64
	if err := db.Raw("INSERT INTO services(direction_id,code,name,description,active,applicant_role) SELECT id,'study','Тест','',false,'student' FROM directions LIMIT 1 RETURNING id").Scan(&id).Error; err != nil || id == 0 {
		t.Fatal(id, err)
	}
	s := service.DocumentTemplates{DocumentTemplates: storage.DocumentTemplates{DB: db}}
	doc := &api.DocumentTemplate{Draft: &api.DocumentDraft{Title: "Справка", Html: "<p>{{number}}</p>", Fields: []*api.DocumentField{{Name: "number", Label: "Номер", Type: "text", SourceKey: "registry.number", Required: true}}}, Services: &api.DocumentTemplateServices{ServiceIds: []int64{id}}}
	var err error
	doc, err = s.Save(ctx, doc)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Exec("CREATE FUNCTION fail_publication() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test'; END $$; CREATE TRIGGER reject BEFORE INSERT ON document_versions FOR EACH ROW EXECUTE FUNCTION fail_publication()").Error; err != nil {
		t.Fatal(err)
	}
	if _, err = s.Publish(ctx, doc.Id, doc.Revision, "test"); err == nil {
		t.Fatal("expected rollback")
	}
	if _, err := s.PublishedVersionForService(ctx, id); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("failed publication exposed a draft: %v", err)
	}
	if err = db.Exec("DROP TRIGGER reject ON document_versions").Error; err != nil {
		t.Fatal(err)
	}
	doc, err = s.Publish(ctx, doc.Id, doc.Revision, "test")
	if err != nil {
		t.Fatal(err)
	}
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	cfg, form, err := catalog.GetConfiguration(ctx, id)
	if err != nil || cfg.Entry.CertificateJournal {
		t.Fatalf("publication changed service settings: %v, %v", cfg.Entry, err)
	}
	entry := cfg.Entry
	entry.CertificateJournal = true
	choice := &storage.InitialPDFTemplate{ID: doc.Id, Revision: doc.Revision, PublishedVersionID: doc.PublishedVersionId}
	save := func() error {
		_, err := catalog.SaveWithProcessing(ctx, entry, cfg.Version(), form, nil, nil, nil, nil, choice)
		return err
	}
	if err = save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accepted no delivery method: %v", err)
	}
	entry.Paper = true
	if err = save(); err != nil {
		t.Fatal(err)
	}
	doc, err = s.Get(ctx, doc.Id)
	if err != nil {
		t.Fatal(err)
	}
	doc.Services.ServiceIds = nil
	if _, err := s.Save(ctx, doc); !errors.Is(err, storage.ErrJournalBinding) {
		t.Fatalf("removed a journal binding: %v", err)
	}
	doc.Services.ServiceIds = []int64{id}
	doc.Draft.AutoPdfServiceIds = []int64{id}
	doc, err = s.Save(ctx, doc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Publish(ctx, doc.Id, doc.Revision, "test"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("allowed automatic delivery for a journal: %v", err)
	}
	doc.Draft.AutoPdfServiceIds = nil
	doc, err = s.Save(ctx, doc)
	if err != nil {
		t.Fatal(err)
	}
	published, err := s.Publish(ctx, doc.Id, doc.Revision, "test")
	if err != nil || published.PublishedVersionId == choice.PublishedVersionID {
		t.Fatal(published, err)
	}
	if _, err = catalog.Delete(ctx, id); !errors.Is(err, storage.ErrJournalBinding) {
		t.Fatalf("deleted journal service: %v", err)
	}
	if err = storage.NewServiceSettingsStorage(db).ReplaceRooms(ctx, id, models.ServiceRoomAny, nil); !errors.Is(err, storage.ErrJournalOptions) {
		t.Fatalf("allowed a room: %v", err)
	}
	if err = storage.NewServiceRoutesStorage(db).ReplaceWorkflow(ctx, models.ServiceWorkflow{ServiceID: id, Stages: []models.WorkflowStage{{Code: "test"}}}, 0); !errors.Is(err, storage.ErrJournalOptions) {
		t.Fatalf("allowed workflow stages: %v", err)
	}
	form.Fields = []*entity.FormField{{Code: "test", Name: "Поле", Type: entity.FormFieldType_FORM_FIELD_TYPE_ROOM}}
	if _, _, err = service.NewServiceFormService(storage.NewServiceFormStorage(db)).Update(ctx, id, 0, form); !errors.Is(err, storage.ErrJournalOptions) {
		t.Fatalf("allowed an extra field: %v", err)
	}
}
