package storage

import (
	"errors"
	"os"
	"slices"
	"strings"
	"testing"

	"dvgmu/tasks"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestDocumentTemplatesStandalone(t *testing.T) {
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
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent), TranslateError: true})
	must(err)
	sqlDB, err := db.DB()
	must(err)
	defer sqlDB.Close()
	tx := db.Begin()
	defer tx.Rollback()
	schema := "documents_" + uuid.NewString()[:8]
	must(tx.Exec("CREATE SCHEMA " + schema + "; SET LOCAL search_path TO " + schema).Error)
	must(tx.Exec("CREATE TABLE services(id BIGINT PRIMARY KEY, certificate_journal BOOLEAN NOT NULL DEFAULT false); INSERT INTO services(id) VALUES (1),(2),(3),(4)").Error)
	must(tx.Exec("CREATE TABLE certificate_services(type_id INTEGER PRIMARY KEY, service_id BIGINT); INSERT INTO certificate_services VALUES (6,1),(7,2)").Error)
	apply := func(name string) {
		t.Helper()
		sql, err := tasks.MigrationsFS.ReadFile("db/migrations/task/" + name)
		must(err)
		up, _, _ := strings.Cut(string(sql), "-- +goose Down")
		must(tx.Exec(up).Error)
	}
	for _, name := range []string{"00051_document_templates.sql", "00052_service_document_templates.sql", "00053_study_certificate_requisites.sql", "00054_document_mdm_sources.sql", "00055_document_sources.sql", "00058_document_template_binding_publication.sql"} {
		apply(name)
	}

	s := DocumentTemplates{DB: tx}
	ctx := t.Context()
	const scholarshipMigration = "00059_study_scholarship_default.sql"
	scholarship := func(draft *api.DocumentDraft) *api.DocumentField {
		for _, field := range draft.Fields {
			if field.Name == "scholarship" {
				return field
			}
		}
		t.Fatal("missing scholarship field")
		return nil
	}
	before, err := s.List(ctx)
	must(err)
	if len(before) != 1 {
		t.Fatalf("expected one seeded template, got %d", len(before))
	}
	studyID := before[0].Id
	priorVersion, err := s.PublishedVersionForService(ctx, 1)
	must(err)
	prior, err := s.PublishedSnapshot(ctx, priorVersion)
	must(err)
	if scholarship(prior).DefaultValue.GetStringValue() != "yes" {
		t.Fatal("migration fixture is missing the original default")
	}

	must(tx.SavePoint("before_scholarship").Error)
	apply(scholarshipMigration)
	clean, err := s.Get(ctx, studyID)
	must(err)
	if scholarship(clean.Draft).DefaultValue != nil || !proto.Equal(clean.Draft, clean.Versions[0].Snapshot) {
		t.Fatal("fresh installation has a selected scholarship option")
	}
	must(tx.RollbackTo("before_scholarship").Error)

	custom, err := s.Get(ctx, studyID)
	must(err)
	custom.Draft.Title = "Своя справка"
	scholarship(custom.Draft).DefaultValue = structpb.NewStringValue("no")
	custom, err = s.Save(ctx, custom)
	must(err)
	apply(scholarshipMigration)
	upgraded, err := s.Get(ctx, studyID)
	must(err)
	if !proto.Equal(upgraded.Draft, custom.Draft) || upgraded.Revision != custom.Revision+1 ||
		!slices.Equal(upgraded.Services.GetServiceIds(), []int64{1}) {
		t.Fatalf("migration changed a custom draft or a service link: %v", upgraded)
	}
	retained, err := s.PublishedSnapshot(ctx, priorVersion)
	must(err)
	if !proto.Equal(retained, prior) {
		t.Fatal("previous scholarship publication changed")
	}
	studyVersion, err := s.PublishedVersionForService(ctx, 1)
	must(err)
	seed, err := s.PublishedSnapshot(ctx, studyVersion)
	must(err)
	expected := proto.CloneOf(prior)
	scholarship(expected).DefaultValue = nil
	if studyVersion == priorVersion || !proto.Equal(seed, expected) {
		t.Fatal("new publication should only clear the original scholarship default")
	}
	sources, err := s.Sources(ctx)
	must(err)
	if !slices.ContainsFunc(sources, func(src *api.DocumentMdmSource) bool { return src.Key == "student.group" && src.Type == "text" }) {
		t.Fatal("missing MDM group source")
	}
	if seed.Fields[0].MdmKey != "last_name" || seed.Fields[0].Example == nil {
		t.Fatalf("lost study binding or example: %v", seed.Fields[0])
	}
	var original string
	must(tx.Raw("SELECT snapshot FROM document_versions WHERE created_by = 'system:study-certificate-requisites'").Scan(&original).Error)
	if strings.Contains(original, "mdmKey") {
		t.Fatal("previous publication changed")
	}
	if seed.Title != "Справка об обучении" || !strings.Contains(seed.Html, "Основание выдачи справки:") {
		t.Fatalf("unexpected study certificate draft: %v", seed)
	}
	for name, key := range map[string]string{"certificate_date": "registry.date", "certificate_number": "registry.number"} {
		if !strings.Contains(seed.Html, "{{"+name+"}}") || !slices.ContainsFunc(seed.Fields, func(f *api.DocumentField) bool {
			return f.Name == name && f.SourceKey == key && f.Required && f.DefaultValue == nil && f.MdmKey == ""
		}) {
			t.Fatalf("missing registry field %s", name)
		}
	}
	for _, name := range []string{"reference_number", "reference_date", "order_number", "order_date"} {
		if !strings.Contains(seed.Html, "{{"+name+"}}") || !slices.ContainsFunc(seed.Fields, func(f *api.DocumentField) bool {
			return f.Name == name && f.DefaultValue == nil && f.MdmKey == "" && f.SourceKey == ""
		}) {
			t.Fatalf("missing optional requisite %s", name)
		}
	}
	noPublication := func(serviceID int64) {
		t.Helper()
		if _, err := s.PublishedVersionForService(ctx, serviceID); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("service %d has a published template: %v", serviceID, err)
		}
	}
	noPublication(2)
	m, err := s.Save(ctx, &api.DocumentTemplate{
		Draft: &api.DocumentDraft{
			Title: "Old", Html: "{{answer}}", Fields: []*api.DocumentField{{Name: "answer", Type: "boolean", Label: "Ответ", Example: structpb.NewBoolValue(false)}},
		},
		Services: &api.DocumentTemplateServices{ServiceIds: []int64{3, 2}},
	})
	must(err)
	noPublication(2)
	noPublication(3)
	must(s.Publish(ctx, m, "admin"))
	if err := s.Publish(ctx, m, "admin"); !errors.Is(err, ErrTemplateConflict) {
		t.Fatalf("stale revision accepted: %v", err)
	}
	first := m.Draft
	m, err = s.Get(ctx, m.Id)
	must(err)
	if !proto.Equal(m.Draft, first) || len(m.Versions) != 1 || !proto.Equal(first, m.Versions[0].Snapshot) {
		t.Fatalf("unexpected published snapshot: %v", m)
	}
	checkVersion := func(serviceID, expected int64) {
		t.Helper()
		version, err := s.PublishedVersionForService(ctx, serviceID)
		must(err)
		if version != expected {
			t.Fatalf("service %d uses version %d, want %d", serviceID, version, expected)
		}
	}
	firstVersion := m.Versions[0].Id
	checkVersion(2, firstVersion)
	checkVersion(3, firstVersion)
	other, err := s.Save(ctx, &api.DocumentTemplate{Draft: m.Draft})
	must(err)
	must(s.Publish(ctx, other, "admin"))

	m.Draft = &api.DocumentDraft{Title: "New", Html: "<p>Text</p>"}
	m.Services = &api.DocumentTemplateServices{ServiceIds: []int64{1, 4}}
	if _, err := s.Save(ctx, m); !errors.Is(err, ErrTemplateServiceTaken) {
		t.Fatalf("assignment owned by another template was accepted: %v", err)
	}
	checkVersion(1, studyVersion)
	checkVersion(2, firstVersion)
	checkVersion(3, firstVersion)
	noPublication(4)

	m.Services = &api.DocumentTemplateServices{ServiceIds: []int64{99}}
	if _, err := s.Save(ctx, m); !errors.Is(err, ErrTemplateServiceGone) {
		t.Fatalf("assignment of an unknown service was accepted: %v", err)
	}
	m.Services = nil
	m, err = s.Save(ctx, m)
	must(err)
	if !slices.Equal(m.Services.GetServiceIds(), []int64{2, 3}) {
		t.Fatalf("omitting services changed links: %v", m.Services)
	}
	checkVersion(2, firstVersion)
	checkVersion(3, firstVersion)
	must(s.Publish(ctx, m, "admin"))
	m, err = s.Get(ctx, m.Id)
	must(err)
	if len(m.Versions) != 2 || m.Versions[0].Version != 2 || !proto.Equal(m.Draft, m.Versions[0].Snapshot) || !proto.Equal(first, m.Versions[1].Snapshot) {
		t.Fatalf("versions must be independent: %v", m)
	}
	for _, version := range m.Versions {
		snapshot, err := s.PublishedSnapshot(ctx, version.Id)
		must(err)
		if !proto.Equal(snapshot, version.Snapshot) {
			t.Fatalf("wrong snapshot for version %d: %v", version.Id, snapshot)
		}
	}
	if _, err := s.PublishedSnapshot(ctx, 0); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("unknown version returned a draft or latest version: %v", err)
	}
	checkVersion(2, m.Versions[0].Id)
	checkVersion(3, m.Versions[0].Id)
	list, err := s.List(ctx)
	must(err)
	i := slices.IndexFunc(list, func(template *api.DocumentTemplate) bool { return template.Id == m.Id })
	if len(list) != 3 || i < 0 || list[i].Draft.Title != "New" || list[i].Versions[0].Version != 2 ||
		!slices.Equal(list[i].Services.GetServiceIds(), []int64{2, 3}) {
		t.Fatalf("unexpected list: %v", list)
	}

	secondVersion := m.Versions[0].Id
	m.Services = &api.DocumentTemplateServices{ServiceIds: []int64{4}}
	m, err = s.Save(ctx, m)
	must(err)
	if !m.HasUnpublishedServiceChanges || !slices.Equal(m.Services.GetServiceIds(), []int64{4}) {
		t.Fatalf("unexpected draft links: %v", m)
	}
	checkVersion(2, secondVersion)
	checkVersion(3, secondVersion)
	noPublication(4)

	other, err = s.Get(ctx, other.Id)
	must(err)
	other.Services = &api.DocumentTemplateServices{ServiceIds: []int64{2}}
	if _, err := s.Save(ctx, other); !errors.Is(err, ErrTemplateServiceTaken) {
		t.Fatalf("published link was released by saving the draft: %v", err)
	}
	must(s.Publish(ctx, m, "admin"))
	m, err = s.Get(ctx, m.Id)
	must(err)
	if m.HasUnpublishedServiceChanges {
		t.Fatalf("link changes still pending after publication: %v", m)
	}
	noPublication(2)
	noPublication(3)
	checkVersion(4, m.Versions[0].Id)

	other, err = s.Save(ctx, other)
	must(err)
	noPublication(2)
	must(s.Publish(ctx, other, "admin"))
	other, err = s.Get(ctx, other.Id)
	must(err)
	checkVersion(2, other.Versions[0].Id)
}

func TestReadDocumentDraftWithLegacyNameCase(t *testing.T) {
	const raw = `{"fields":[{"name":"recipient","type":"text","label":"Получатель","nameCase":"dative","sourceKey":"computed.full_name","example":"Иванов Пётр"}]}`
	draft := &api.DocumentDraft{}
	if err := readDocumentDraft(raw, draft); err != nil {
		t.Fatal(err)
	}
	want := &api.DocumentDraft{Fields: []*api.DocumentField{{
		Name: "recipient", Type: "text", Label: "Получатель", SourceKey: "computed.full_name", Example: structpb.NewStringValue("Иванов Пётр"),
	}}}
	if !proto.Equal(draft, want) {
		t.Fatalf("unexpected draft %v", draft)
	}
}

func TestReadDocumentDraftBeforeSourceRemoval(t *testing.T) {
	const raw = `{"title":"Test","scenarios":[{"target":{"module":"example"}}],"fields":[{"name":"amount","source":"form.count","fallback":true,"type":"number","example":0}]}`
	draft := &api.DocumentDraft{}
	if err := readDocumentDraft(raw, draft); err != nil {
		t.Fatal(err)
	}
	want := &api.DocumentDraft{Title: "Test", Fields: []*api.DocumentField{{Name: "amount", Type: "number", Example: structpb.NewNumberValue(0)}}}
	if !proto.Equal(draft, want) {
		t.Fatalf("unexpected draft %v", draft)
	}
	if err := readDocumentDraft(`{"fields":"invalid"}`, draft); err == nil {
		t.Fatal("invalid field data accepted")
	}
}
