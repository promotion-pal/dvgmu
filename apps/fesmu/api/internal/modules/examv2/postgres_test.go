package examv2

import (
	"connectrpc.com/connect"
	"context"
	api "dvgmu/api"
	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/storage"
	pb "fesmu/contract/fesmu/exam/service/v2"
	"github.com/google/uuid"
	"github.com/pressly/goose/v3"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"os"
	"testing"
)

func TestV2PostgresGenerateFrozenVariantsAndRevision(t *testing.T) {
	dsn := os.Getenv("EXAM_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("EXAM_TEST_DB_DSN not set")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sql, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sql.Close() })
	goose.SetBaseFS(api.MigrationsFS)
	if err := goose.SetDialect("postgres"); err != nil {
		t.Fatal(err)
	}
	if err := goose.Up(sql, "migrations/test"); err != nil {
		t.Fatal(err)
	}
	ctx := auth.WithUser(context.Background(), &auth.User{UUID: uuid.NewString(), Roles: []string{auth.RoleAdmin}})
	m := New(db, nil)
	b := validBank()
	b.Discipline = uuid.NewString()
	b.ApprovedBy = ""
	b.ReviewNotes = ""
	original := proto.CloneOf(b)
	saved, err := m.BankSave(ctx, connect.NewRequest(&pb.BankSaveRequest{Bank: b}))
	if err != nil {
		t.Fatal(err)
	}
	created := saved.Msg.Bank
	generated := []int64{}
	t.Cleanup(func() {
		for _, id := range generated {
			db.Delete(&models.Test{}, id)
		}
		db.Delete(&BankRecord{}, created.Id)
	})
	if !proto.Equal(b, original) {
		t.Fatal("create changed the input bank")
	}
	b = created
	result, err := m.VariantsGenerate(ctx, connect.NewRequest(&pb.VariantsGenerateRequest{BankId: b.Id, Revision: b.Revision}))
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Msg.Variants) != 2 {
		t.Fatal("incorrect number of variants")
	}
	for _, v := range result.Msg.Variants {
		generated = append(generated, v.TestId)
		test, err := storage.TestStorageNew(db).TestByID(ctx, v.TestId)
		if err != nil {
			t.Fatal(err)
		}
		if len(test.Questions) != 1 || !test.ExamSettings.Enabled || test.ExamSettings.Discipline != b.Discipline {
			t.Fatal("blueprint not frozen")
		}
	}
	// Old revision must never overwrite or regenerate from an unseen bank edit.
	b.Discipline += " edited"
	original = proto.CloneOf(b)
	updated, err := m.BankSave(ctx, connect.NewRequest(&pb.BankSaveRequest{Bank: b}))
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(b, original) || updated.Msg.Bank.Id != b.Id || updated.Msg.Bank.Revision != original.Revision+1 {
		t.Fatal("update must return a new revision without changing the input")
	}
	if _, err := m.BankSave(ctx, connect.NewRequest(&pb.BankSaveRequest{Bank: b})); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("stale bank update accepted", err)
	}
	if _, err := m.VariantsGenerate(ctx, connect.NewRequest(&pb.VariantsGenerateRequest{BankId: b.Id, Revision: b.Revision})); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("stale revision accepted", err)
	}
	old, err := storage.TestStorageNew(db).TestByID(ctx, generated[0])
	if err != nil {
		t.Fatal(err)
	}
	if old.ExamSettings.Discipline == b.Discipline {
		t.Fatal("bank edits changed historical variant")
	}
}

func TestBankSaveDoesNotNormalizeInvalidRequestInPlace(t *testing.T) {
	m := New(&gorm.DB{}, nil)
	ctx := auth.WithUser(t.Context(), &auth.User{Roles: []string{auth.RoleAdmin}})
	b := validBank()
	b.AcademicYear = ""
	before := proto.CloneOf(b)
	if _, err := m.BankSave(ctx, connect.NewRequest(&pb.BankSaveRequest{Bank: b})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid bank: %v", err)
	}
	if !proto.Equal(b, before) {
		t.Fatal("failed validation changed the input sections")
	}
}
