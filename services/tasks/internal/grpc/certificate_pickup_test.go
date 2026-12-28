package grpc

import (
	"context"
	"errors"
	"testing"
	"time"

	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

func certificateTestOrder(t *testing.T, db *gorm.DB, author string) (context.Context, service.TaskRegistration) {
	t.Helper()
	ctx := access.WithApplicant(t.Context(), access.Applicant{ID: author, IsStudent: true})
	var id int64
	if err := db.Raw("SELECT id FROM services WHERE certificate_journal AND code='study-certificate'").Scan(&id).Error; err != nil {
		t.Fatal(err)
	}
	version, err := (storage.DocumentTemplates{DB: db}).PublishedVersionForService(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	return ctx, service.TaskRegistration{
		ServiceID: id, Title: "Об обучении", Description: "Бумажная копия", IdempotencyKey: "fesmu-certificate:42",
		CertificateRoute: "faculty:10", CertificateVersionID: version, CertificateDeliveryMethod: "paper",
	}
}

func TestCertificatePickup(t *testing.T) {
	db := taskAccessDB(t)
	store := storage.NewTaskStorage(db)
	author := uuid.NewString()
	ctx, order := certificateTestOrder(t, db, author)
	if err := db.Exec(`INSERT INTO service_form_versions(service_id,version,schema) VALUES(?,1,'{"basic":{"titleMode":"TASK_TITLE_MODE_SERVICE","descriptionHidden":true}}')`, order.ServiceID).Error; err != nil {
		t.Fatal(err)
	}
	task, err := service.NewTaskService(store, time.UTC, nil).CreateFromOrder(ctx, order, author)
	if err != nil {
		t.Fatal(err)
	}
	if task.FormVersion == nil || *task.FormVersion != 1 || task.Description != "Бумажная копия" {
		t.Fatal("order did not retain version and delivery details")
	}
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
	progress := storage.CertificateProgress{
		TaskUUID: task.UUID, Author: author, ID: 42, ReadyAt: &ready,
		ServiceID: order.ServiceID, VersionID: order.CertificateVersionID, DeliveryMethod: order.CertificateDeliveryMethod,
	}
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
	wrong = progress
	wrong.VersionID++
	if store.ApplyCertificateProgress(ctx, wrong) == nil {
		t.Fatal("wrong publication accepted")
	}
	wrong = progress
	wrong.ServiceID++
	if store.ApplyCertificateProgress(ctx, wrong) == nil {
		t.Fatal("wrong service accepted")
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
	completed := false
	rows, err := store.ListMine(ctx, author, models.TaskListFilter{Completed: &completed}, nil, 10)
	must(err)
	if len(rows) != 1 || rows[0].Attention != 2 {
		t.Fatalf("paper order missing collection action: %+v", rows)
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

func TestElectronicCertificateCannotBypassJournal(t *testing.T) {
	db := taskAccessDB(t)
	store := storage.NewTaskStorage(db)
	svc := service.NewTaskService(store, time.UTC, nil)
	author, clerk := uuid.NewString(), uuid.NewString()
	ctx, order := certificateTestOrder(t, db, author)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	order.CertificateDeliveryMethod = "electronic"
	order.Description = "Электронная справка"
	if _, err := svc.Create(ctx, order, author, ""); !errors.Is(err, service.ErrInvalidTask) {
		t.Fatalf("reserved idempotency key in a public request: %v", err)
	}
	if _, err := svc.Create(ctx, service.TaskRegistration{ServiceID: order.ServiceID, Title: order.Title, IdempotencyKey: uuid.NewString()}, author, ""); !errors.Is(err, storage.ErrTaskServiceUnavailable) {
		t.Fatalf("generic submission bypassed the journal: %v", err)
	}
	if _, err := svc.CreateFromOrder(t.Context(), order, author); !errors.Is(err, storage.ErrApplicantRole) {
		t.Fatalf("accepted applicant without the student role: %v", err)
	}
	wrong := order
	wrong.CertificateDeliveryMethod = "other"
	if _, err := svc.CreateFromOrder(ctx, wrong, author); !errors.Is(err, storage.ErrTaskServiceUnavailable) {
		t.Fatalf("accepted invalid delivery: %v", err)
	}
	wrong = order
	wrong.CertificateVersionID = -1
	if _, err := svc.CreateFromOrder(ctx, wrong, author); !errors.Is(err, storage.ErrTaskServiceUnavailable) {
		t.Fatalf("accepted invalid version: %v", err)
	}
	// The outbox delivers an accepted order after the service has been disabled.
	must(db.Exec("UPDATE services SET active=false,electronic=false WHERE id=?", order.ServiceID).Error)
	task, err := svc.CreateFromOrder(ctx, order, author)
	must(err)
	again, err := svc.CreateFromOrder(ctx, order, author)
	must(err)
	if again.ID != task.ID {
		t.Fatal("second delivery registered another task")
	}
	wrong = order
	wrong.CertificateVersionID++
	if _, err := svc.CreateFromOrder(ctx, wrong, author); !errors.Is(err, storage.ErrTaskRegistrationKeyConflict) {
		t.Fatalf("retried with a different version: %v", err)
	}
	must(db.Create(&models.DirectionAccess{DirectionID: *task.DirectionID, Role: models.DirectionExecutor, UserUUID: clerk}).Error)
	must(db.Exec("UPDATE tasks SET assignee_uuid=? WHERE id=?", clerk, task.ID).Error)
	started, err := store.Start(ctx, task.UUID, clerk, task.Version)
	must(err)
	details, err := store.GetAssigned(ctx, clerk, task.UUID)
	must(err)
	if details.CanComplete || !details.CertificateOrder {
		t.Fatal("executor was offered generic completion for a journal order")
	}
	if _, err := store.Complete(ctx, task.UUID, clerk, started.Version, "Готово"); !errors.Is(err, storage.ErrTaskCompleteUnavailable) {
		t.Fatalf("generic completion bypassed the journal: %v", err)
	}
	ready := task.CreatedAt.Add(time.Hour).Truncate(time.Microsecond)
	progress := storage.CertificateProgress{
		TaskUUID: task.UUID, Author: author, ID: 42, ReadyAt: &ready,
		ServiceID: order.ServiceID, VersionID: order.CertificateVersionID, DeliveryMethod: order.CertificateDeliveryMethod,
	}
	must(store.ApplyCertificateProgress(ctx, progress))
	progress.IssuedAt = &ready
	progress.PickupActor = author
	if err := store.ApplyCertificateProgress(ctx, progress); !errors.Is(err, storage.ErrTaskCompleteUnavailable) {
		t.Fatalf("issued unsigned certificate: %v", err)
	}
	progress.DeliveryMethod = "paper"
	if err := store.ApplyCertificateProgress(ctx, progress); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("paper receipt for electronic order: %v", err)
	}
	mine, err := svc.GetMine(ctx, author, task.UUID)
	must(err)
	if mine.StatusName != "Ожидает подписи" || mine.CompletedAt != nil || mine.HasResultPDF {
		t.Fatalf("wrong signature state: %+v", mine)
	}
	completed := false
	rows, err := store.ListMine(ctx, author, models.TaskListFilter{Completed: &completed}, nil, 10)
	must(err)
	if len(rows) != 1 || rows[0].Attention >= 2 {
		t.Fatalf("electronic order suggested a collection action: %+v", rows)
	}
	history, err := svc.GetHistoryMine(ctx, author, task.UUID)
	must(err)
	if len(history) == 0 || history[len(history)-1].Kind != "certificate_signature" {
		t.Fatalf("misleading electronic order history: %+v", history)
	}
	if _, err := svc.MyResultPDF(ctx, author, task.UUID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("unsigned file exposed: %v", err)
	}
}
