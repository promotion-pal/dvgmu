package grpc

import (
	"connectrpc.com/connect"
	"context"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	files "fesmu/contract/file/service"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	api "fesmu/contract/tasks/service"
	"net/http"
	"net/http/httptest"
	"testing"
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
	if err := db.Exec("DELETE FROM certificate_services WHERE type_id=6").Error; err != nil {
		t.Fatal(err)
	}
	s := service.DocumentTemplates{DocumentTemplates: storage.DocumentTemplates{DB: db}}
	doc := &api.DocumentTemplate{Draft: &api.DocumentDraft{Title: "Справка", Html: "<p>{{number}}</p>", Fields: []*api.DocumentField{{Name: "number", Label: "Номер", Type: "text", SourceKey: "registry.number", Required: true}}, CertificateTypes: map[int64]int32{id: 6}}, Services: &api.DocumentTemplateServices{ServiceIds: []int64{id}}}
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
	if kinds, err := s.CertificateTypes(ctx, []int64{id}); err != nil || len(kinds) != 0 {
		t.Fatal(kinds, err)
	}
	if err = db.Exec("DROP TRIGGER reject ON document_versions").Error; err != nil {
		t.Fatal(err)
	}
	doc, err = s.Publish(ctx, doc.Id, doc.Revision, "test")
	if err != nil {
		t.Fatal(err)
	}
	if kinds, err := s.CertificateTypes(ctx, []int64{id}); err != nil || len(kinds) != 1 || kinds[0] != 6 {
		t.Fatal(kinds, err)
	}
	if _, err = s.Publish(ctx, doc.Id, doc.Revision, "test"); err != nil {
		t.Fatal(err)
	}
}
