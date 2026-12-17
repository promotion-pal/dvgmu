package grpc

import (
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
	task, err := service.NewTaskService(store, time.UTC, nil).Create(t.Context(), service.TaskRegistration{
		ServiceID: id, Title: "Об обучении", Description: "Бумажная копия", IdempotencyKey: "fesmu-certificate:42", CertificateRoute: "faculty:10",
	}, author, "")
	if err != nil {
		t.Fatal(err)
	}
	if store.ConfirmCertificatePickup(t.Context(), task.UUID, uuid.NewString(), 42) == nil || store.ConfirmCertificatePickup(t.Context(), task.UUID, author, 43) == nil {
		t.Fatal("unrelated receipt accepted")
	}
	for range 2 {
		if err := store.ConfirmCertificatePickup(t.Context(), task.UUID, author, 42); err != nil {
			t.Fatal(err)
		}
	}
	var count int64
	err = db.Raw(`SELECT count(*) FROM tasks t JOIN statuses s ON s.id=t.status_id JOIN task_events e ON e.task_id=t.id
 WHERE t.uuid=? AND t.completed_at IS NOT NULL AND s.code='certificate-done' AND e.kind='completed' AND e.actor_id=?`, task.UUID, author).Scan(&count).Error
	if err != nil || count != 1 {
		t.Fatalf("completion count %d: %v", count, err)
	}
}
