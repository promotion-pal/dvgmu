package storage

import (
	"context"
	"os"
	"testing"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestTeachingAssignmentsPostgres(t *testing.T) {
	dsn := os.Getenv("TEST_ASSIGNMENTS_PG_DSN")
	if dsn == "" {
		t.Skip("set TEST_ASSIGNMENTS_PG_DSN for PostgreSQL integration test")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	tx := db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()
	for _, sql := range []string{
		"CREATE TEMP TABLE test_teaching_assignments (subject_key text PRIMARY KEY, subject text NOT NULL, sector_ids jsonb NOT NULL, updated_at timestamptz DEFAULT now()) ON COMMIT DROP",
		"CREATE TEMP TABLE tests (id bigint, subject text, test_type text, teaching_sector_ids jsonb) ON COMMIT DROP",
		"INSERT INTO tests VALUES (1,'Анатомия','current','[]'),(2,'Анатомия','gia','[9]'),(3,'Физиология','current','[8]')",
	} {
		if err := tx.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	store := NewTestStorage(tx)
	ctx := context.Background()
	if err := store.SaveTeachingAssignment(ctx, " Анатомия ", []int64{2, 4}); err != nil {
		t.Fatal(err)
	}
	ids, err := store.TeachingAssignment(ctx, "Анатомия")
	if err != nil || len(ids) != 2 || ids[0] != 2 || ids[1] != 4 {
		t.Fatalf("ids %v, error %v", ids, err)
	}
	var scopes []string
	if err := tx.Raw("SELECT teaching_sector_ids::text FROM tests ORDER BY id").Scan(&scopes).Error; err != nil {
		t.Fatal(err)
	}
	if len(scopes) != 3 || scopes[0] != "[2, 4]" || scopes[1] != "[9]" || scopes[2] != "[8]" {
		t.Fatalf("unexpected scopes: %v", scopes)
	}
	if err := store.SaveTeachingAssignment(ctx, "Анатомия", []int64{}); err != nil {
		t.Fatal(err)
	}
	ids, err = store.TeachingAssignment(ctx, "Анатомия")
	if err != nil || len(ids) != 0 {
		t.Fatalf("removed mapping: %v, %v", ids, err)
	}
	if err := tx.Raw("SELECT teaching_sector_ids::text FROM tests ORDER BY id").Scan(&scopes).Error; err != nil {
		t.Fatal(err)
	}
	if scopes[0] != "[]" || scopes[1] != "[9]" {
		t.Fatalf("unexpected cleared scopes: %v", scopes)
	}
}
