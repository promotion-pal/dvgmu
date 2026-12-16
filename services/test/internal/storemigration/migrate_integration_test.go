package storemigration

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"dvgmu/test"
	"dvgmu/test/internal/config"
	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/storage"
	"github.com/jackc/pgx/v5"
	"github.com/pressly/goose/v3"
)

// This test creates and removes uniquely named databases on a disposable PostgreSQL server.
// Set TEST_STORAGE_PG_PORT to enable it. The user must have CREATEDB.
func TestSplitPreservesHistory(t *testing.T) {
	port := os.Getenv("TEST_STORAGE_PG_PORT")
	if port == "" {
		t.Skip("set TEST_STORAGE_PG_PORT to run against a disposable PostgreSQL server")
	}
	host, user, password := os.Getenv("TEST_STORAGE_PG_HOST"), os.Getenv("TEST_STORAGE_PG_USER"), os.Getenv("TEST_STORAGE_PG_PASSWORD")
	if host == "" {
		host = "127.0.0.1"
	}
	if user == "" {
		user = "postgres"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	cfg := config.DatabaseConfig{Host: host, Port: port, User: user, Password: password, DBName: fmt.Sprintf("test_split_%d", time.Now().UnixNano()), SSLMode: "disable"}
	adminCfg := cfg
	adminCfg.DBName = "postgres"
	admin, err := storage.New(adminCfg, log)
	if err != nil {
		t.Fatal(err)
	}
	adminPool, _ := admin.DB()
	defer adminPool.Close()
	quote := func(name string) string { return pgx.Identifier{name}.Sanitize() }
	if _, err := adminPool.ExecContext(ctx, "CREATE DATABASE "+quote(cfg.DBName)); err != nil {
		t.Fatal(err)
	}
	defer func() {
		for _, suffix := range []string{"_gia", "_pre_exam", "_exam", ""} {
			if _, err := adminPool.ExecContext(context.Background(), "DROP DATABASE IF EXISTS "+quote(cfg.DBName+suffix)+" WITH (FORCE)"); err != nil {
				t.Errorf("cleanup: %v", err)
			}
		}
	}()
	base, err := storage.New(cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	pool, _ := base.DB()
	defer pool.Close()
	if err := goose.SetDialect("postgres"); err != nil {
		t.Fatal(err)
	}
	goose.SetBaseFS(test.MigrationsFS)
	if err := goose.UpTo(pool, "db/migrations/test", 24); err != nil {
		t.Fatal(err)
	}

	type legacy struct {
		kind                                               string
		testID, sessionID, attemptID, questionID, optionID int64
	}
	var records []legacy
	for _, item := range []struct{ kind, oldType, examKind string }{
		{"current", "current", ""}, {"exam", "exam", ""}, {"pre_exam", "exam", "pre_exam"}, {"gia", "exam", "gia"},
	} {
		r := legacy{kind: item.kind}
		scan := func(query string, dest *int64, args ...any) {
			t.Helper()
			if err := pool.QueryRowContext(ctx, query, args...).Scan(dest); err != nil {
				t.Fatal(err)
			}
		}
		scan("INSERT INTO tests (owner_user_id,title,subject,test_type,exam_kind,discipline,faculty_code,course,created_at,updated_at) VALUES (10,$1,'Анатомия',$2,$3,'anatomy',10,1,now(),now()) RETURNING id", &r.testID, item.kind, item.oldType, item.examKind)
		// An issued session can reference a question version no longer in the bank.
		scan("INSERT INTO test_questions (test_id,position,prompt,section,is_active) VALUES ($1,1,'Старая версия','Раздел',false) RETURNING id", &r.questionID, r.testID)
		scan("INSERT INTO test_options (question_id,position,text,is_correct) VALUES ($1,1,'Да',true) RETURNING id", &r.optionID, r.questionID)
		var activeQuestionID, bankID int64
		scan("INSERT INTO test_questions (test_id,position,prompt,section) VALUES ($1,1,'Новая версия','Раздел') RETURNING id", &activeQuestionID, r.testID)
		if item.kind != "exam" {
			scan("INSERT INTO test_banks (owner_user_id,title,test_type,exam_kind,discipline,faculty_code,course,created_at,updated_at) VALUES (10,$1,$2,$3,'anatomy',10,1,now(),now()) RETURNING id", &bankID, item.kind, item.oldType, item.examKind)
			if _, err := pool.ExecContext(ctx, "INSERT INTO test_bank_variants (bank_id,bank_revision,test_id,title,duration_minutes,created_at) VALUES ($1,1,$2,'Вариант',20,now())", bankID, r.testID); err != nil {
				t.Fatal(err)
			}
		}
		snapshot, err := json.Marshal(map[string]any{
			"ID": r.testID, "Type": item.oldType, "ExamKind": item.examKind,
			"Title": item.kind, "GiaSectionQuotas": []map[string]any{{"Section": "Раздел", "QuestionCount": 1}},
			"Questions": []any{map[string]any{"ID": r.questionID, "TestID": r.testID, "Position": 1, "Prompt": "Вопрос", "Section": "Раздел", "Active": true,
				"Options": []any{map[string]any{"ID": r.optionID, "QuestionID": r.questionID, "Position": 1, "Text": "Да", "IsCorrect": true}}}},
		})
		if err != nil {
			t.Fatal(err)
		}
		scan("INSERT INTO test_sessions (test_id,created_by_user_id,mode,status,created_at,target_scope,question_count,test_snapshot_json) VALUES ($1,10,'supervised','closed',now(),'course',1,$2::jsonb) RETURNING id", &r.sessionID, r.testID, string(snapshot))
		scan("INSERT INTO test_attempts (session_id,user_id,group_code,status,started_at,rules_accepted_at,question_ids,total_count,correct_count,score_percent) VALUES ($1,20,'101','completed',now(),now(),jsonb_build_array($2::bigint),1,1,100) RETURNING id", &r.attemptID, r.sessionID, r.questionID)
		if _, err := pool.ExecContext(ctx, "INSERT INTO test_answers (attempt_id,question_id,option_id,created_at) VALUES ($1,$2,$3,now())", r.attemptID, r.questionID, r.optionID); err != nil {
			t.Fatal(err)
		}
		records = append(records, r)
	}
	// Never write into a destination already participating in another split.
	targetCfg := cfg
	targetCfg.DBName += "_exam"
	if _, err := adminPool.ExecContext(ctx, "CREATE DATABASE "+quote(targetCfg.DBName)); err != nil {
		t.Fatal(err)
	}
	target, err := storage.New(targetCfg, log)
	if err != nil {
		t.Fatal(err)
	}
	if err := storage.MigrateDatabase(target, log); err != nil {
		t.Fatal(err)
	}
	targetPool, err := target.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer targetPool.Close()
	if _, err := targetPool.ExecContext(ctx, "INSERT INTO test_store_state (singleton, exam_database, pre_exam_database, gia_database) VALUES (TRUE, 'other_exam', 'other_pre', 'other_gia')"); err != nil {
		t.Fatal(err)
	}
	if err := Run(ctx, cfg, log); err == nil || !strings.Contains(err.Error(), "already an active test store") {
		t.Fatalf("expected active destination refusal, got %v", err)
	}
	if _, err := targetPool.ExecContext(ctx, "DELETE FROM test_store_state"); err != nil {
		t.Fatal(err)
	}
	if err := Run(ctx, cfg, log); err != nil {
		t.Fatal(err)
	}
	if err := Run(ctx, cfg, log); err == nil {
		t.Fatal("second migration should refuse to alter an active split")
	}
	routed, err := storage.OpenTestStorage(cfg, base, log)
	if err != nil {
		t.Fatal(err)
	}
	for _, record := range records {
		t.Run(record.kind, func(t *testing.T) {
			test, err := routed.TestFetch(ctx, record.testID)
			if err != nil || test.Type != record.kind || len(test.Questions) != 1 {
				t.Fatalf("test: %+v, %v", test, err)
			}
			session, err := routed.SessionFetch(ctx, record.sessionID)
			if err != nil || session.Test.Type != record.kind || len(session.Test.Questions) != 1 || session.Test.Questions[0].ID != record.questionID {
				t.Fatalf("session: %+v, %v", session, err)
			}
			attempt, err := routed.AttemptFetch(ctx, record.attemptID)
			if err != nil || attempt.Status != "completed" || attempt.ScorePercent != 100 || len(attempt.Answers) != 1 || attempt.Answers[0].OptionID != record.optionID {
				t.Fatalf("attempt: %+v, %v", attempt, err)
			}
			newTest := &models.Test{OwnerUserID: 10, Title: "Новый", Subject: "Анатомия", Discipline: "anatomy", FacultyCode: 10, Course: 1, Type: record.kind,
				Questions: []models.Question{{Prompt: "Вопрос", Section: "Раздел", Options: []models.Option{{Text: "Да", IsCorrect: true}, {Text: "Нет"}}}}}
			if err := routed.CreateTest(ctx, newTest); err != nil {
				t.Fatal(err)
			}
			offsets := map[string]int64{"current": 0, "exam": storage.StoreIDRange, "pre_exam": 2 * storage.StoreIDRange, "gia": 3 * storage.StoreIDRange}
			if newTest.ID <= offsets[record.kind] || newTest.ID >= offsets[record.kind]+storage.StoreIDRange {
				t.Fatalf("wrong test ID %d", newTest.ID)
			}
			sessionNew := &models.Session{TestID: newTest.ID, Test: *newTest, CreatedByUserID: 10, Mode: "supervised", TargetScope: "course", DurationMinutes: 20, QuestionCount: 1, Status: "open", CreatedAt: time.Now()}
			if err := routed.TestSessionIssue(ctx, sessionNew); err != nil {
				t.Fatal(err)
			}
			attemptNew, err := routed.AttemptStart(ctx, sessionNew.ID, 21, "101", 10, 1, time.Now())
			if err != nil {
				t.Fatal(err)
			}
			q := attemptNew.Session.Test.Questions[0]
			if err := routed.SaveAttemptQuestionAnswers(ctx, attemptNew.ID, 21, q.ID, []models.Answer{{QuestionID: q.ID, OptionID: q.Options[0].ID}}); err != nil {
				t.Fatal(err)
			}
			result, err := routed.CompleteAttempt(ctx, attemptNew.ID, 21, time.Now(), false, false)
			if err != nil || result.ScorePercent != 100 {
				t.Fatalf("result: %+v, %v", result, err)
			}
		})
	}
}
