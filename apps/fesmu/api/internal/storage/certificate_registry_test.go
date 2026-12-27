package storage

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"dvgmu/api/internal/domain/models"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestCertificateRegistry(t *testing.T) {
	db, schema := certificateTestDB(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	second, err := gorm.Open(postgres.Open(os.Getenv("CERTIFICATE_TEST_DSN")))
	must(err)
	pool, err := second.DB()
	must(err)
	defer pool.Close()
	pool.SetMaxOpenConns(1)
	must(second.Exec("SET search_path TO " + schema).Error)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	store := CertificateStorageNew(db)
	now := time.Now().Truncate(time.Microsecond)
	order := &models.CertificateOrder{Type: 6, Status: statusIssued, StudentMdmID: 1, Copies: 1, DeliveryMethod: "paper"}
	fail := errors.New("renderer unavailable")
	failed := func(o *models.CertificateOrder) (bool, error) { return false, fail }
	if err := store.CertificateOrderPrint(ctx, order, "test", now, failed); !errors.Is(err, fail) {
		t.Fatal(err)
	}
	var count int64
	must(db.Model(&models.CertificateOrder{}).Count(&count).Error)
	if count != 0 || order.ID != 0 || order.RegistryNumber != "" {
		t.Fatal("failed issuance left an order")
	}
	registered := func(o *models.CertificateOrder) (bool, error) {
		if o.ID == 0 || o.CreatedAt.IsZero() || o.RegistryNumber == "" || o.RegisteredAt == nil {
			return false, fmt.Errorf("missing data at render time: %+v", o)
		}
		return true, nil
	}
	must(store.CertificateOrderPrint(ctx, order, "test", now, registered))
	if order.RegistryNumber == "" || !order.RegisteredAt.Equal(now) {
		t.Fatalf("issued order: %+v", order)
	}
	must(db.Exec(`INSERT INTO certificate_orders(student_mdm_id,student_name,type,status,ordered_by)
VALUES (5,'test',6,1,'test'),(5,'legacy',6,1,'test'),(5,'cancelled',6,4,'test')`).Error)
	var id int64
	must(db.Raw("SELECT id FROM certificate_orders WHERE student_name='test'").Scan(&id).Error)
	must(db.Exec("INSERT INTO certificate_tasks(order_id,author,label,task_number) VALUES(?,gen_random_uuid(),'test','X-42')", id).Error)
	existing := &models.CertificateOrder{ID: id}
	if err := store.CertificateOrderPrint(ctx, existing, "test", now, failed); !errors.Is(err, fail) {
		t.Fatal(err)
	}
	pending, err := store.CertificateOrderByID(ctx, id)
	must(err)
	rows, err := store.CertificateOrderFetch(ctx, statusOrdered, "X-42")
	must(err)
	if pending.TaskNumber != "X-42" || len(rows) != 1 || rows[0].ID != id {
		t.Fatalf("order lookup by task: %+v, rows: %+v", pending, rows)
	}
	if pending.Status != statusOrdered || pending.RegistryNumber != "" || pending.RegisteredAt != nil {
		t.Fatalf("failed print: %+v", pending)
	}
	copies := [2]models.CertificateOrder{*pending, *pending}
	done := make(chan error, 2)
	for i, st := range []*CertificateStorage{store, CertificateStorageNew(second)} {
		go func() {
			done <- st.CertificateOrderPrint(ctx, &copies[i], "test", now.Add(time.Duration(i)*time.Hour), registered)
		}()
	}
	must(<-done)
	must(<-done)
	saved, err := store.CertificateOrderByID(ctx, id)
	must(err)
	if saved.Status != statusReady || saved.RegistryNumber == "" || saved.RegistryNumber == order.RegistryNumber || !saved.RegisteredAt.Equal(*saved.ReadyAt) {
		t.Fatalf("record: %+v", saved)
	}
	for _, printed := range copies {
		if printed.RegistryNumber != saved.RegistryNumber || !printed.RegisteredAt.Equal(*saved.RegisteredAt) || printed.TaskNumber != "X-42" {
			t.Fatalf("inconsistent registration: %+v", printed)
		}
	}
	legacy := &models.CertificateOrder{ID: id + 1}
	must(store.CertificateOrderPrint(ctx, legacy, "test", now, func(*models.CertificateOrder) (bool, error) { return false, nil }))
	legacy, err = store.CertificateOrderByID(ctx, legacy.ID)
	must(err)
	if legacy.Status != statusReady || legacy.RegisteredAt != nil || legacy.RegistryNumber != "" {
		t.Fatal("legacy document registered")
	}
	if err := store.CertificateOrderPrint(ctx, &models.CertificateOrder{ID: id + 2}, "test", now, registered); !errors.Is(err, models.ErrCertificateCancelled) {
		t.Fatal("cancelled order printed", err)
	}
}
