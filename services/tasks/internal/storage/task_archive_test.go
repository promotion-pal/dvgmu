package storage

import (
	"os"
	"strings"
	"testing"

	"dvgmu/tasks"
	"dvgmu/tasks/internal/domain/models"
	"github.com/google/uuid"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestArchiveAfterTransfer(t *testing.T) {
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
	defer pool.Close()
	tx := db.Begin()
	defer tx.Rollback()
	schema := "archive_" + uuid.NewString()[:8]
	must(tx.Exec("CREATE SCHEMA " + schema + "; SET LOCAL search_path TO " + schema).Error)
	files, err := tasks.MigrationsFS.ReadDir("db/migrations/task")
	must(err)
	for _, file := range files {
		raw, err := tasks.MigrationsFS.ReadFile("db/migrations/task/" + file.Name())
		must(err)
		up, _, _ := strings.Cut(string(raw), "-- +goose Down")
		must(tx.Exec(up).Error)
	}

	ctx := t.Context()
	store := NewTaskStorage(tx)
	author, executor := uuid.NewString(), uuid.NewString()
	dir := models.Direction{Code: "test", Name: "test"}
	must(tx.Create(&dir).Error)
	service := models.Service{DirectionID: dir.ID, Code: "test", Name: "test"}
	must(tx.Create(&service).Error)
	q := models.Queue{DirectionID: &dir.ID, Code: "test", Name: "test"}
	must(tx.Create(&q).Error)
	must(tx.Create(&models.DirectionAccess{DirectionID: dir.ID, Role: models.DirectionExecutor, UserUUID: executor}).Error)
	working := models.Status{Code: "working", Name: "working"}
	must(tx.Create(&working).Error)
	task := models.Task{Title: "Заявка", Number: uuid.NewString(), AuthorID: author, AssigneeUUID: &executor, QueueID: &q.Code, DirectionID: &dir.ID, ServiceID: &service.ID, StatusID: &working.ID, ExtraFields: `{"code": "a"}`}
	must(tx.Create(&task).Error)
	must(tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: "transferred", ActorID: &executor}).Error)
	f := WorkspaceFilter{Archive: true, Participation: "sent"}
	read := func() WorkspacePage {
		page, err := store.Workspace(ctx, executor, f, 25, func(ids []string) []string {
			if len(ids) > 0 {
				t.Fatal("restricted applicant used for search")
			}
			return nil
		})
		must(err)
		return page
	}
	if page := read(); page.Total != 1 || page.Rows[0].UUID != task.UUID {
		t.Fatalf("accessible: %+v", page)
	}
	must(tx.Model(&task).Update("assignee_uuid", nil).Error)
	page := read()
	if page.Total != 1 || len(page.Rows) != 1 {
		t.Fatalf("lost activity: %+v", page)
	}
	row := page.Rows[0]
	if row.MyAction != "transferred" || row.ActedAt.IsZero() || row.UUID != "" || row.Title != "" || row.Number != "" || row.Applicant != "" || row.QueueName != "" || row.ServiceName != "" || row.StatusName != "" || row.ResultExcerpt != "" {
		t.Fatalf("restricted: %+v", row)
	}
	f.Search = task.Title
	if read().Total != 0 {
		t.Fatal("found restricted title")
	}
	f.Search = ""
	f.DirectionID = &dir.ID
	if read().Total != 0 {
		t.Fatal("found restricted direction")
	}
}
