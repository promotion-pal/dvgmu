package grpc

import (
	"log/slog"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
)

func TestListDocumentTemplatesCertificateServices(t *testing.T) {
	db := taskAccessDB(t)
	var ids []int64
	if err := db.Table("services").Where("certificate_journal").Order("id").Pluck("id", &ids).Error; err != nil {
		t.Fatal(err)
	}
	controller := DocumentTemplateController{
		Service: service.DocumentTemplates{DocumentTemplates: storage.DocumentTemplates{DB: db}},
		Log:     slog.Default(),
	}
	res, err := controller.ListDocumentTemplates(t.Context(), connect.NewRequest(&api.ListDocumentTemplatesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) == 0 || !slices.Equal(res.Msg.CertificateServiceIds, ids) {
		t.Fatalf("certificate services: got %v, want %v", res.Msg.CertificateServiceIds, ids)
	}
}

func TestCertificateSeedKeepsPublicationsAndDrafts(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	seed, err := tasks.MigrationsFS.ReadFile("db/migrations/task/00072_seed_certificates.sql")
	must(err)
	templates := storage.DocumentTemplates{DB: db}
	type binding struct {
		Code                             string
		TemplateID, ServiceID, VersionID int64
	}
	bindings := func() []binding {
		var rows []binding
		must(db.Raw(`SELECT s.code,b.service_id,b.template_id,
 (SELECT id FROM document_versions WHERE template_id=b.template_id ORDER BY version DESC LIMIT 1) AS version_id
 FROM services s JOIN service_document_templates b ON b.service_id=s.id AND b.published
 WHERE s.certificate_journal ORDER BY s.code`).Scan(&rows).Error)
		return rows
	}
	before := bindings()
	if len(before) != 2 || before[0].Code != "enrollment-certificate" || before[1].Code != "study-certificate" {
		t.Fatal(before)
	}
	must(db.Exec("DELETE FROM service_document_templates WHERE service_id=?", before[0].ServiceID).Error)
	custom, err := templates.Get(ctx, before[1].TemplateID)
	must(err)
	custom.Draft.Title = "Черновик сотрудника"
	custom, err = templates.Save(ctx, custom)
	must(err)
	must(db.Exec(string(seed)).Error)
	must(db.Exec(string(seed)).Error)
	if after := bindings(); !slices.Equal(after, before) {
		t.Fatalf("seed changed publications: %v, want %v", after, before)
	}
	for i, b := range before {
		item, err := templates.Get(ctx, b.TemplateID)
		must(err)
		if len(item.Versions) != []int{1, 5}[i] {
			t.Fatalf("%s: unexpected version count %d", b.Code, len(item.Versions))
		}
		if b.TemplateID == custom.Id && (item.Draft.Title != custom.Draft.Title || item.Revision != custom.Revision) {
			t.Fatal("seed overwrote a local draft")
		}
		for name, typ := range map[string]string{"order_date": "date", "order_number": "text"} {
			if !slices.ContainsFunc(item.Versions[0].Snapshot.Fields, func(field *api.DocumentField) bool {
				return field.Name == name && field.Type == typ && field.Required == (b.Code == "enrollment-certificate") && field.DefaultValue == nil && field.SourceKey == "" && field.MdmKey == ""
			}) {
				t.Fatalf("%s: invalid manual field %s", b.Code, name)
			}
		}
	}
}
