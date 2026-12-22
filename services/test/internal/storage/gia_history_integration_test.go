package storage

import (
	"context"
	"os"
	"testing"
	"time"

	"dvgmu/test/internal/domain/models"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestGiaResultHistoryPostgres(t *testing.T) {
	dsn := os.Getenv("GIA_TEST_PG_DSN")
	if dsn == "" {
		t.Skip("set GIA_TEST_PG_DSN for the isolated PostgreSQL check")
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
	for _, statement := range []string{
		"CREATE TEMP TABLE tests (id bigint, test_type text, faculty_code integer, discipline text, subject text) ON COMMIT DROP",
		"CREATE TEMP TABLE test_sessions (id bigint, test_id bigint) ON COMMIT DROP",
		"CREATE TEMP TABLE test_attempts (id bigint, session_id bigint, user_id bigint, status text, started_at timestamptz, completed_at timestamptz, correct_count integer, total_count integer, score_percent numeric) ON COMMIT DROP",
		"INSERT INTO tests VALUES (1,'gia',40,'anatomy','Анатомия'), (2,'gia',40,'physiology','Физиология'), (3,'gia',20,'anatomy','Анатомия'), (4,'exam',40,'anatomy','Анатомия'), (5,'gia',40,'unspecified','Химия')",
		"INSERT INTO test_sessions VALUES (10,1), (11,1), (12,2), (13,3), (14,4), (15,5)",
		"INSERT INTO test_attempts VALUES (1,10,101,'completed','2026-12-14 01:00Z','2026-12-14 02:00Z',86,100,86), (2,11,101,'completed','2026-12-28 01:00Z','2026-12-28 02:00Z',94,100,94), (3,12,101,'completed','2026-12-10 01:00Z','2026-12-10 02:00Z',80,100,80), (4,13,101,'completed','2026-12-10 01:00Z','2026-12-10 02:00Z',80,100,80), (5,14,101,'completed','2026-12-10 01:00Z','2026-12-10 02:00Z',80,100,80), (6,10,102,'in_progress','2026-12-14 01:00Z',NULL,0,100,0), (7,15,101,'completed','2026-12-12 01:00Z','2026-12-12 02:00Z',75,100,75)",
	} {
		if err := tx.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	before := time.Date(2026, 12, 28, 2, 0, 0, 0, time.UTC)
	store := NewTestStorage(tx)
	results, err := store.GiaResultHistory(context.Background(), 11, models.Test{FacultyCode: 40, Discipline: "anatomy"}, []int64{101, 102}, before)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 || results[0].UserID != 101 || results[0].CorrectCount != 86 {
		t.Fatalf("unexpected history: %+v", results)
	}
	results, err = store.GiaResultHistory(context.Background(), 11, models.Test{FacultyCode: 40, Discipline: "unspecified", Subject: "Химия"}, []int64{101}, before)
	if err != nil || len(results) != 1 || results[0].CorrectCount != 75 {
		t.Fatalf("subject history: %+v, %v", results, err)
	}
}
