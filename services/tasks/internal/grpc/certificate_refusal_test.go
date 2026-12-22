package grpc

import (
	"testing"
	"time"

	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"github.com/google/uuid"
)

func TestCertificateRefusal(t *testing.T) {
	db := taskAccessDB(t)
	store := storage.NewTaskStorage(db)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	var serviceID int64
	must(db.Raw("SELECT service_id FROM certificate_services WHERE type_id=6").Scan(&serviceID).Error)
	author := uuid.NewString()
	task, err := service.NewTaskService(store, time.UTC, nil).Create(ctx, service.TaskRegistration{
		ServiceID: serviceID, Title: "Об обучении", Description: "Заказ справки", IdempotencyKey: "fesmu-certificate:42", CertificateRoute: new(string),
	}, author, "")
	must(err)
	ready := task.CreatedAt.Add(time.Hour).Truncate(time.Microsecond)
	refused := ready.Add(time.Hour)
	const reason = "Нет данных о зачислении"
	event := storage.CertificateProgress{
		TaskUUID: task.UUID, Author: author, ID: 42, RefusedAt: &refused, CancelReason: reason,
	}
	wrong := event
	wrong.ID++
	if store.ApplyCertificateProgress(ctx, wrong) == nil {
		t.Fatal("wrong order accepted")
	}
	wrong = event
	wrong.Author = uuid.NewString()
	if store.ApplyCertificateProgress(ctx, wrong) == nil {
		t.Fatal("wrong author accepted")
	}
	must(store.ApplyCertificateProgress(ctx, event))
	must(store.ApplyCertificateProgress(ctx, event))
	must(store.ApplyCertificateProgress(ctx, storage.CertificateProgress{
		TaskUUID: task.UUID, Author: author, ID: 42, ReadyAt: &ready,
	}))
	details, err := store.GetMine(ctx, author, task.UUID)
	must(err)
	if details.StatusName != "Отказано" || details.Result == nil || *details.Result != reason ||
		details.CompletedAt == nil || !details.CompletedAt.Equal(refused) || details.CertificateReadyAt != nil {
		t.Fatalf("unexpected student task details: %+v", details)
	}
	var count int64
	must(db.Raw("SELECT count(*) FROM task_events WHERE task_id=? AND kind='certificate_refused'", task.ID).Scan(&count).Error)
	if count != 1 {
		t.Fatalf("refusal history entries: %d", count)
	}
}
