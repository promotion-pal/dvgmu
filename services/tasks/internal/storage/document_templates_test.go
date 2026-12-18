package storage

import (
	"errors"
	"os"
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
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	must(err)
	sqlDB, err := db.DB()
	must(err)
	defer sqlDB.Close()
	tx := db.Begin()
	defer tx.Rollback()
	schema := "documents_" + uuid.NewString()[:8]
	must(tx.Exec("CREATE SCHEMA " + schema + "; SET LOCAL search_path TO " + schema).Error)
	sql, err := tasks.MigrationsFS.ReadFile("db/migrations/task/00051_document_templates.sql")
	must(err)
	up, _, _ := strings.Cut(string(sql), "-- +goose Down")
	must(tx.Exec(up).Error)

	s := DocumentTemplates{DB: tx}
	ctx := t.Context()
	target := &api.DocumentTarget{Module: "example", Scenario: "demo", Purpose: "main"}
	m, err := s.Save(ctx, &api.DocumentTemplate{Draft: &api.DocumentDraft{
		Title: "Old", Html: "{{answer}}", Fields: []*api.DocumentField{{Name: "answer", Type: "boolean", Source: "demo.answer"}},
		Scenarios: []*api.ScenarioBinding{{Target: target}},
	}})
	must(err)
	m.Draft.Scenarios[0].Snapshot = []*api.DocumentSource{{Key: "demo.answer", Type: "boolean", Label: "Answer", Example: structpb.NewBoolValue(false)}}
	must(s.Publish(ctx, m, "admin"))
	if err := s.Publish(ctx, m, "admin"); !errors.Is(err, ErrTemplateConflict) {
		t.Fatalf("stale revision accepted: %v", err)
	}
	first := m.Draft
	m, err = s.Get(ctx, m.Id)
	must(err)
	if len(m.Draft.Scenarios[0].Snapshot) != 0 || len(m.Versions) != 1 || !proto.Equal(first, m.Versions[0].Snapshot) {
		t.Fatalf("unexpected published snapshot: %v", m)
	}
	other, err := s.Save(ctx, &api.DocumentTemplate{Draft: m.Draft})
	must(err)
	must(s.Publish(ctx, other, "admin"))
	m.Draft = &api.DocumentDraft{Title: "New", Html: "<p>Text</p>"}
	m, err = s.Save(ctx, m)
	must(err)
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
	list, err := s.List(ctx)
	must(err)
	if len(list) != 2 || list[0].Draft.Title != "New" || list[0].Versions[0].Version != 2 {
		t.Fatalf("unexpected list: %v", list)
	}
}
