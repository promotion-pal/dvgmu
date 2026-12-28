package storage

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"dvgmu/tasks"
	"dvgmu/tasks/internal/domain/models"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestTaskResultDocuments(t *testing.T) {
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
	schema := "results_" + uuid.NewString()[:8]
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
	working, waiting, done := models.Status{Code: "working", Name: "working"}, models.Status{Code: "waiting", Name: "waiting"}, models.Status{Code: "done", Name: "done", Terminal: true}
	archived := models.Status{Code: "archived-test", Name: "archived", Terminal: true}
	for _, status := range []*models.Status{&working, &waiting, &done, &archived} {
		must(tx.Create(status).Error)
	}
	must(tx.Exec("INSERT INTO service_complete_transitions(service_id,from_status_id,to_status_id) VALUES(?,?,?)", service.ID, working.ID, done.ID).Error)
	var version int64
	must(tx.Raw("SELECT max(id) FROM document_versions").Scan(&version).Error)
	newTask := func() models.Task {
		task := models.Task{Title: "Заявка", Number: uuid.NewString(), AuthorID: author, AssigneeUUID: &executor, QueueID: &q.Code, DirectionID: &dir.ID, ServiceID: &service.ID, StatusID: &working.ID, ExtraFields: `{"code": "a"}`}
		must(tx.Create(&task).Error)
		return task
	}
	calls := 0
	broken := errors.New("renderer failed")
	store.SetResultRenderer(func(ctx context.Context, writer *gorm.DB, task models.Task) (int64, []byte, error) {
		calls++
		if writer == nil || task.Result == nil || task.ResultSubmittedAt == nil || task.UUID == "" || task.Number == "" || task.AuthorID != author || task.AssigneeUUID == nil || *task.AssigneeUUID != executor || task.ExtraFields != `{"code": "a"}` {
			t.Fatalf("incomplete render snapshot %+v", task)
		}
		switch *task.Result {
		case "fail":
			return 0, nil, broken
		case "skip":
			return 0, nil, nil
		case "invalid":
			return version, []byte("not PDF"), nil
		}
		return version, []byte("%PDF-" + *task.Result), nil
	})
	check := func(task models.Task, actor, want string) {
		t.Helper()
		has, err := store.HasResultPDF(ctx, actor, task.UUID)
		must(err)
		pdf, err := store.MyResultPDF(ctx, actor, task.UUID)
		if want == "" {
			if has || !errors.Is(err, gorm.ErrRecordNotFound) || len(pdf) > 0 {
				t.Fatalf("document exposed to %s: %q %v", actor, pdf, err)
			}
			return
		}
		must(err)
		if !has || string(pdf) != "%PDF-"+want {
			t.Fatalf("document %q, expected %q", pdf, want)
		}
	}
	stored := func(task models.Task, want bool) {
		t.Helper()
		var n int64
		must(tx.Table("task_result_documents").Where("task_id = ? AND version_id = ?", task.ID, version).Count(&n).Error)
		if (n == 1) != want {
			t.Fatalf("stored rows %d for task %d, want %t", n, task.ID, want)
		}
	}

	task := newTask()
	if _, err := store.Complete(ctx, task.UUID, author, 1, "wrong user"); !errors.Is(err, gorm.ErrRecordNotFound) || calls != 0 {
		t.Fatalf("unauthorized render: %v", err)
	}
	if _, err := store.Complete(ctx, task.UUID, executor, 1, "fail"); !errors.Is(err, broken) {
		t.Fatal("renderer did not abort completion", err)
	}
	if _, err := store.Complete(ctx, task.UUID, executor, 1, "invalid"); err == nil {
		t.Fatal("invalid PDF accepted")
	}
	stored(task, false)
	must(tx.Exec("INSERT INTO service_result_dispute_settings(service_id,return_status_id,dispute_timeout_minutes) VALUES(?,?,10)", service.ID, working.ID).Error)
	_, err = store.Complete(ctx, task.UUID, executor, 1, "first")
	must(err)
	check(task, executor, "")
	check(task, author, "first")
	templates := DocumentTemplates{DB: tx}
	forms, err := templates.OpenTaskForms(ctx, service.ID)
	must(err)
	if len(forms) != 1 {
		t.Fatal("publication must check the form while the task can be disputed")
	}
	_, err = store.DisputeResult(ctx, author, task.UUID, 2, "исправьте")
	must(err)
	stored(task, false)
	check(task, author, "")
	_, err = store.Complete(ctx, task.UUID, executor, 3, "skip")
	must(err)
	check(task, author, "")

	must(tx.Exec("UPDATE tasks SET dispute_due_at = now() - interval '1 minute' WHERE id = ?", task.ID).Error)
	forms, err = templates.OpenTaskForms(ctx, service.ID)
	must(err)
	if len(forms) != 0 {
		t.Fatal("expired dispute window should not block publication")
	}

	must(tx.Exec("INSERT INTO service_result_review_settings(service_id,waiting_status_id,review_timeout_minutes) VALUES(?,?,10)", service.ID, waiting.ID).Error)
	task = newTask()
	calls = 0
	_, err = store.Complete(ctx, task.UUID, executor, 1, "pending")
	must(err)
	stored(task, true)
	check(task, author, "")
	_, err = store.DecideResult(ctx, author, task.UUID, 2, false, "верните")
	must(err)
	stored(task, false)
	_, err = store.Complete(ctx, task.UUID, executor, 3, "revised")
	must(err)
	_, err = store.DecideResult(ctx, author, task.UUID, 4, true, "")
	must(err)
	check(task, author, "revised")
	task = newTask()
	_, err = store.Complete(ctx, task.UUID, executor, 1, "auto")
	must(err)
	must(tx.Exec("UPDATE task_result_reviews SET due_at=? WHERE task_id=?", time.Now().Add(-time.Hour), task.ID).Error)
	closed, err := store.CloseExpiredResultReviews(ctx, 10)
	must(err)
	check(task, author, "auto")
	if closed != 1 || calls != 3 {
		t.Fatalf("closed=%d renders=%d", closed, calls)
	}

	task = newTask()
	calls = 0
	must(tx.Create(&models.TaskHandoff{TaskID: task.ID, Position: 1, QueueCode: q.Code, InitialStatusID: working.ID}).Error)
	_, err = store.Complete(ctx, task.UUID, executor, 1, "intermediate")
	must(err)
	if calls != 0 {
		t.Fatal("attempted to render an intermediate result")
	}
	issue := models.WorkflowAction{Code: "issue", CloseStatusID: done.ID, ResultText: "Справка подготовлена", IssueResultPDF: proto.Bool(true)}
	reject := models.WorkflowAction{Code: "reject", CloseStatusID: done.ID, RequiresComment: true, IssueResultPDF: proto.Bool(false)}
	stage := models.WorkflowStage{Code: "last", StatusID: working.ID, QueueCode: q.Code, Actions: []models.WorkflowAction{issue, reject}}
	addWorkflow := func(stage models.WorkflowStage) models.Task {
		t.Helper()
		task := newTask()
		must(tx.Create(&models.TaskWorkflow{TaskID: task.ID, WorkflowVersion: 1, StageCode: stage.Code, Stages: []models.WorkflowStage{stage}}).Error)
		return task
	}

	task = addWorkflow(stage)
	for range 2 {
		pending, err := store.ExecuteWorkflowAction(ctx, task.UUID, executor, issue.Code, "", 1)
		must(err)
		if pending.CompletedAt != nil || pending.StatusID != waiting.ID || pending.Version != 2 {
			t.Fatalf("workflow skipped result review: %+v", pending)
		}
	}
	stored(task, true)
	check(task, author, "")
	review, err := store.GetResultReview(ctx, author, task.UUID)
	must(err)
	if !review.CanDecide || review.Result != issue.ResultText || calls != 1 {
		t.Fatal("expected one submission for the author to review", review, calls)
	}
	if _, err := store.DecideResult(ctx, executor, task.UUID, 2, true, ""); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("executor accepted their own result", err)
	}
	_, err = store.DecideResult(ctx, author, task.UUID, 2, false, "Исправьте")
	must(err)
	stored(task, false)
	_, err = store.ExecuteWorkflowAction(ctx, task.UUID, executor, issue.Code, "Исправлено", 3)
	must(err)
	accepted, err := store.DecideResult(ctx, author, task.UUID, 4, true, "")
	must(err)
	if accepted.CompletedAt == nil || *accepted.StatusID != done.ID || accepted.Version != 5 {
		t.Fatal("expected final status after acceptance", accepted)
	}
	if _, err := store.DecideResult(ctx, author, task.UUID, 4, true, ""); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("accepted twice", err)
	}
	check(task, author, "Исправлено")

	settings := NewServiceSettingsStorage(tx)
	must(settings.UpdateResultReviewSettings(ctx, service.ID, &models.ServiceResultReviewSettings{
		ServiceID: service.ID, WaitingStatusID: working.ID, ReviewTimeoutMinutes: 1440,
	}))
	if _, err := store.Complete(ctx, newTask().UUID, executor, 1, "same status"); !errors.Is(err, ErrResultReviewUnavailable) {
		t.Fatal("direct completion must use a distinct waiting status", err)
	}
	reportStage := stage
	reportStage.ReportRequired = true
	reportStage.Actions = []models.WorkflowAction{issue, {Code: "return", ReturnReport: true, RequiresComment: true}}
	task = addWorkflow(reportStage)
	_, err = store.SubmitTaskReport(ctx, task.UUID, author, "Автор", 1, []models.TaskReportFile{
		{Name: "report.pdf", MainReport: true, Content: []byte("%PDF-1.4\nReport")},
	})
	must(err)
	_, err = store.ExecuteWorkflowAction(ctx, task.UUID, executor, issue.Code, "", 2)
	must(err)
	actions, err := store.GetWorkflowActions(ctx, task.UUID, executor)
	must(err)
	if len(actions.Actions) != 0 {
		t.Fatal("workflow actions available while the author is reviewing")
	}
	_, err = store.DecideResult(ctx, author, task.UUID, 3, false, "Доработать")
	must(err)
	actions, err = store.GetWorkflowActions(ctx, task.UUID, executor)
	must(err)
	if len(actions.Actions) == 0 {
		t.Fatal("returning a result blocked the report stage")
	}

	must(settings.UpdateResultReviewSettings(ctx, service.ID, nil))
	calls = 0
	task = addWorkflow(stage)
	if _, err := store.ExecuteWorkflowAction(ctx, task.UUID, executor, issue.Code, "fail", 1); !errors.Is(err, broken) {
		t.Fatal("workflow did not roll back", err)
	}
	for range 2 {
		_, err = store.ExecuteWorkflowAction(ctx, task.UUID, executor, issue.Code, "", 1)
		must(err)
	}
	check(task, author, "Справка подготовлена")
	if calls != 2 {
		t.Fatal("replayed workflow rendered twice")
	}

	// Both actions can share the same final status. PDF issuance belongs to
	// the action, while the rejection reason is the owner's result.
	assertRejected := func(task models.Task) {
		t.Helper()
		if _, err := store.ExecuteWorkflowAction(ctx, task.UUID, executor, reject.Code, "", 1); !errors.Is(err, ErrTaskWorkflowComment) {
			t.Fatalf("rejection accepted without a reason: %v", err)
		}
		reason := "Отказ в оформлении"
		_, err := store.ExecuteWorkflowAction(ctx, task.UUID, executor, reject.Code, reason, 1)
		must(err)
		details, err := store.GetMine(ctx, author, task.UUID)
		must(err)
		if details.CompletedAt == nil || details.Result == nil || *details.Result != reason {
			t.Fatalf("owner does not see completed rejection and its reason: %+v", details)
		}
		check(task, author, "")
		stored(task, false)
	}
	assertRejected(addWorkflow(stage))
	if calls != 2 {
		t.Fatal("rejection called the PDF renderer")
	}

	legacyStage := stage
	legacyStage.Actions = []models.WorkflowAction{issue, reject}
	legacyStage.Actions[0].IssueResultPDF, legacyStage.Actions[1].IssueResultPDF = nil, nil
	// The active setting also covers open requests with legacy snapshots.
	must(tx.Create(&models.ServiceWorkflow{ServiceID: service.ID, Version: 2, Stages: []models.WorkflowStage{stage}}).Error)
	legacy := addWorkflow(legacyStage)
	_, err = store.ExecuteWorkflowAction(ctx, legacy.UUID, executor, issue.Code, "", 1)
	must(err)
	check(legacy, author, "Справка подготовлена")
	assertRejected(addWorkflow(legacyStage))

	// A reused action code with a different final status must not issue a PDF.
	legacyStage.Actions[0].CloseStatusID = archived.ID
	legacy = addWorkflow(legacyStage)
	_, err = store.ExecuteWorkflowAction(ctx, legacy.UUID, executor, issue.Code, "", 1)
	must(err)
	check(legacy, author, "")
	if calls != 3 {
		t.Fatalf("unexpected render calls: %d", calls)
	}
}
