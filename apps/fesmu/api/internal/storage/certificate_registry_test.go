package storage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"dvgmu/api/internal/domain/models"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestCertificateRegistryBoundary(t *testing.T) {
	db, _ := certificateTestDB(t)
	store := CertificateStorageNew(db)
	if err := db.Exec("SELECT setval('certificate_registry_number_seq', 999999, false)").Error; err != nil {
		t.Fatal(err)
	}
	orders := make([]models.CertificateOrder, 2)
	for i := range orders {
		orders[i] = models.CertificateOrder{
			StudentMdmID: int64(i + 1), ServiceID: 73001, ServiceName: "Справка", VersionID: 17,
			Status: statusOrdered, DeliveryMethod: "paper", Copies: 1,
		}
		if err := store.CertificateOrderCreate(t.Context(), &orders[i]); err != nil {
			t.Fatal(err)
		}
	}
	for i, want := range []string{"999999", "1000000"} {
		pdf, err := store.CertificateOrderPrint(t.Context(), &orders[i], "test", time.Now(), func(o *models.CertificateOrder) ([]byte, error) {
			return []byte("%PDF-" + o.RegistryNumber), nil
		})
		if err != nil || string(pdf) != "%PDF-"+want || orders[i].RegistryNumber != want || orders[i].VersionID != 17 {
			t.Fatalf("registration %s: order=%+v, pdf=%q, err=%v", want, orders[i], pdf, err)
		}
	}
}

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
	order := &models.CertificateOrder{ServiceID: 73001, ServiceName: "Справка", VersionID: 17, Status: statusIssued, StudentMdmID: 1, Copies: 1, DeliveryMethod: "paper"}
	fail := errors.New("renderer unavailable")
	failed := func(o *models.CertificateOrder) ([]byte, error) { return nil, fail }
	if _, err := store.CertificateOrderPrint(ctx, order, "test", now, failed); !errors.Is(err, fail) {
		t.Fatal(err)
	}
	var count int64
	must(db.Model(&models.CertificateOrder{}).Count(&count).Error)
	if count != 0 || order.ID != 0 || order.RegistryNumber != "" {
		t.Fatal("failed issuance left an order")
	}
	var renders atomic.Int32
	registered := func(o *models.CertificateOrder) ([]byte, error) {
		if o.ID == 0 || o.ServiceID != 73001 || o.ServiceName != "Справка" || o.VersionID != 17 || o.CreatedAt.IsZero() || o.RegistryNumber == "" || o.RegisteredAt == nil {
			return nil, fmt.Errorf("missing data at render time: %+v", o)
		}
		return fmt.Appendf(nil, "%%PDF-1.7 %d %d", o.ID, renders.Add(1)), nil
	}
	initial, err := store.CertificateOrderPrint(ctx, order, "test", now, registered)
	must(err)
	duplicate, err := store.CertificateOrderPrint(ctx, order, "staff", now.Add(time.Hour), failed)
	must(err)
	if len(initial) == 0 || !bytes.Equal(initial, duplicate) {
		t.Fatal("direct reprint lost the initial document")
	}
	if order.RegistryNumber == "" || !order.RegisteredAt.Equal(now) {
		t.Fatalf("issued order: %+v", order)
	}
	must(db.Exec(`INSERT INTO certificate_orders(student_mdm_id,student_name,service_id,service_name,version_id,status,ordered_by)
VALUES (5,'test',73001,'Справка',17,1,'test'),(5,'cancelled',73001,'Справка',17,4,'test')`).Error)
	var id int64
	must(db.Raw("SELECT id FROM certificate_orders WHERE student_name='test'").Scan(&id).Error)
	must(db.Exec("INSERT INTO certificate_tasks(order_id,author,task_number) VALUES(?,gen_random_uuid(),'X-42')", id).Error)
	existing := &models.CertificateOrder{ID: id}
	if _, err := store.CertificateOrderPrint(ctx, existing, "test", now, failed); !errors.Is(err, fail) {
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
	var documents [2][]byte
	done := make(chan error, 2)
	for i, st := range []*CertificateStorage{store, CertificateStorageNew(second)} {
		go func() {
			var err error
			documents[i], err = st.CertificateOrderPrint(ctx, &copies[i], "test", now.Add(time.Duration(i)*time.Hour), registered)
			done <- err
		}()
	}
	must(<-done)
	must(<-done)
	if renders.Load() != 2 || len(documents[0]) == 0 || !bytes.Equal(documents[0], documents[1]) || bytes.Equal(initial, documents[0]) {
		t.Fatal("parallel print must render once per order and return the same PDF")
	}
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
	must(store.CertificateOrderCancel(ctx, id, "отказ", "test"))
	if _, err := store.CertificateOrderPrint(ctx, saved, "test", now, registered); !errors.Is(err, models.ErrCertificateCancelled) {
		t.Fatal("cancelled order reprinted", err)
	}
	if _, err := store.CertificateOrderPrint(ctx, &models.CertificateOrder{ID: id + 1}, "test", now, registered); !errors.Is(err, models.ErrCertificateCancelled) {
		t.Fatal("cancelled order printed", err)
	}
}
