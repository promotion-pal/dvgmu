package grpc

import (
	"dvgmu/tasks/internal/domain/models"
	"testing"
	"time"

	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"github.com/google/uuid"
)

func TestCertificatePickup(t *testing.T) {
	db := taskAccessDB(t)
	store := storage.NewTaskStorage(db)
	author := uuid.NewString()
	var id int64
	if err := db.Raw("SELECT service_id FROM certificate_services WHERE type_id=6").Scan(&id).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO service_form_versions(service_id,version,schema) VALUES(?,1,'{"basic":{"titleMode":"TASK_TITLE_MODE_SERVICE","descriptionHidden":true}}')`, id).Error; err != nil {
		t.Fatal(err)
	}
	task, err := service.NewTaskService(store, time.UTC, nil).CreateFromOrder(t.Context(), service.TaskRegistration{
		ServiceID: id, Title: "Об обучении", Description: "Бумажная копия", IdempotencyKey: "fesmu-certificate:42", CertificateRoute: "faculty:10",
	}, author)
	if err != nil {
		t.Fatal(err)
	}
	if task.FormVersion == nil || *task.FormVersion != 1 || task.Description != "Бумажная копия" {
		t.Fatal("order did not retain version and delivery details")
	}
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	clerk := uuid.NewString()
	ready := task.CreatedAt.Add(time.Hour).Truncate(time.Microsecond)
	due := ready.Add(time.Hour)
	issued := ready.Add(10 * 24 * time.Hour)
	must(db.Exec("UPDATE tasks SET sla_due_at=?,assignee_uuid=? WHERE uuid=?", due, clerk, task.UUID).Error)
	must(db.Exec("INSERT INTO queue_view_access(queue_code,user_uuid) SELECT queue_id,? FROM tasks WHERE uuid=?", clerk, task.UUID).Error)
	progress := storage.CertificateProgress{TaskUUID: task.UUID, Author: author, ID: 42, ReadyAt: &ready}
	wrong := progress
	wrong.Author = uuid.NewString()
	if store.ApplyCertificateProgress(ctx, wrong) == nil {
		t.Fatal("wrong author accepted")
	}
	wrong = progress
	wrong.ID++
	if store.ApplyCertificateProgress(ctx, wrong) == nil {
		t.Fatal("wrong order accepted")
	}
	must(store.ApplyCertificateProgress(ctx, progress))
	must(store.ApplyCertificateProgress(ctx, progress))
	if n, err := store.CloseExpiredResultReviews(ctx, 100); n != 0 || err != nil {
		t.Fatalf("auto-closed %d: %v", n, err)
	}
	report := func() models.TaskSLASummary {
		summary, err := store.GetSLASummary(ctx, clerk, models.TaskSLASummaryFilter{}, issued)
		must(err)
		return summary
	}
	details, err := store.GetMine(ctx, author, task.UUID)
	must(err)
	if details.StatusName != "Готова к выдаче" || details.CompletedAt != nil || details.CertificateReadyAt == nil || !details.CertificateReadyAt.Equal(ready) {
		t.Fatal("readiness closed the task or lost the timestamp")
	}
	if s := report(); s.OpenInTime != 1 || s.OpenOverdue != 0 || len(s.Queues) != 1 || s.Queues[0].Overdue != 0 {
		t.Fatalf("waiting affected SLA: %+v", s)
	}
	must(db.Exec("UPDATE tasks SET sla_due_at=? WHERE uuid=?", ready.Add(-time.Minute), task.UUID).Error)
	if s := report(); s.OpenOverdue != 1 || s.Queues[0].Overdue != 1 {
		t.Fatalf("late preparation not counted: %+v", s)
	}
	must(db.Exec("UPDATE tasks SET sla_due_at=? WHERE uuid=?", due, task.UUID).Error)
	receipt := progress
	receipt.IssuedAt = &issued
	receipt.PickupActor = clerk
	must(store.ApplyCertificateProgress(ctx, receipt))
	receipt.PickupActor = author
	must(store.ApplyCertificateProgress(ctx, receipt))
	must(store.ApplyCertificateProgress(ctx, progress))
	if s := report(); s.CompletedInTime != 1 || s.CompletedLate != 0 || len(s.Assignees) != 1 || s.Assignees[0].CompletionSeconds != 3600 {
		t.Fatalf("receipt affected SLA: %+v", s)
	}
	var count int64
	err = db.Raw(`SELECT count(*) FROM tasks t JOIN statuses s ON s.id=t.status_id JOIN task_events e ON e.task_id=t.id
 WHERE t.uuid=? AND t.completed_at IS NOT NULL AND s.code='certificate-done' AND e.kind='completed' AND e.actor_id=?`, task.UUID, clerk).Scan(&count).Error
	if err != nil || count != 1 {
		t.Fatalf("completion count %d: %v", count, err)
	}
}
