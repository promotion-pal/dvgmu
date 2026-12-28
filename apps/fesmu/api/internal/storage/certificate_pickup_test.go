package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func certificateTestDB(t *testing.T) (*gorm.DB, string) {
	t.Helper()
	dsn := os.Getenv("CERTIFICATE_TEST_DSN")
	if dsn == "" {
		t.Skip("set CERTIFICATE_TEST_DSN for PostgreSQL")
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	db, err := gorm.Open(postgres.Open(dsn))
	must(err)
	pool, err := db.DB()
	must(err)
	t.Cleanup(func() { pool.Close() })
	pool.SetMaxOpenConns(1)
	schema := fmt.Sprintf("pickup_%d", time.Now().UnixNano())
	must(db.Exec("CREATE SCHEMA " + schema).Error)
	t.Cleanup(func() { db.Exec("DROP SCHEMA " + schema + " CASCADE") })
	must(db.Exec("SET search_path TO " + schema).Error)
	files, err := filepath.Glob("../../migrations/infrastructure/*_certificate_*.sql")
	must(err)
	migrations := fstest.MapFS{}
	for _, file := range files {
		raw, err := os.ReadFile(file)
		must(err)
		migrations[filepath.Base(file)] = &fstest.MapFile{Data: raw}
	}
	provider, err := goose.NewProvider(goose.DialectPostgres, pool, migrations)
	must(err)
	_, err = provider.Up(t.Context())
	must(err)
	return db, schema
}

func TestCertificateDelivery(t *testing.T) {
	db, _ := certificateTestDB(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(db.Exec(`INSERT INTO certificate_orders(student_mdm_id,student_name,service_id,service_name,version_id,status,ordered_by) VALUES(5,'test',73001,'Справка',17,1,'test'),(5,'staff',73001,'Справка',17,1,'test'),(5,'wait',73001,'Справка',17,1,'test');
 INSERT INTO certificate_tasks(order_id,author) VALUES(1,'00000000-0000-4000-8000-000000000001'),(2,'00000000-0000-4000-8000-000000000001'),(3,'00000000-0000-4000-8000-000000000001')`).Error)
	store := CertificateStorageNew(db)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	const clerk = "00000000-0000-4000-8000-000000000003"
	ready := time.Now().Add(-10 * 24 * time.Hour).Truncate(time.Microsecond)
	for _, n := range []int64{1, 2, 3} {
		must(store.CertificateOrderMarkReady(ctx, n, "dean", ready))
		must(store.CertificateOrderMarkReady(ctx, n, "duplicate", time.Now()))
		o, err := store.CertificateOrderByID(ctx, n)
		must(err)
		if o.Status != statusReady || !o.ReadyAt.Equal(ready) {
			t.Fatal("preparation lost")
		}
	}
	must(store.CertificateOrderMarkIssued(ctx, 2, "dean", clerk, time.Now()))
	must(store.ConfirmPaperPickup(ctx, 2, 5, "student", time.Now()))
	second, err := store.CertificateOrderByID(ctx, 2)
	must(err)
	if second.IssuedBy != "dean" {
		t.Fatal("staff receipt overwritten")
	}
	must(store.ConfirmPaperPickup(ctx, 1, 6, "other", time.Now()))
	must(store.ConfirmPaperPickup(ctx, 1, 5, "student", time.Now()))
	must(store.ConfirmPaperPickup(ctx, 1, 5, "duplicate", time.Now()))
	must(store.CertificateOrderMarkIssued(ctx, 1, "dean", clerk, time.Now()))
	order, err := store.CertificateOrderByID(ctx, 1)
	must(err)
	if order.Status != statusIssued || order.IssuedBy != "student" {
		t.Fatal(order)
	}
	must(db.Exec(`INSERT INTO certificate_orders(student_mdm_id,student_name,service_id,service_name,version_id,status,ordered_by,delivery_method)
 VALUES(5,'refused',73001,'Справка',17,1,'test','electronic'),(5,'unsigned',73001,'Справка',17,1,'test','electronic');
 INSERT INTO certificate_tasks(order_id,author) VALUES(4,'00000000-0000-4000-8000-000000000001'),(5,'00000000-0000-4000-8000-000000000001')`).Error)
	must(store.CertificateOrderMarkReady(ctx, 5, "dean", ready))
	must(store.CertificateOrderMarkIssued(ctx, 5, "dean", clerk, time.Now()))
	unsigned, err := store.CertificateOrderByID(ctx, 5)
	must(err)
	if unsigned.Status != statusReady || unsigned.IssuedAt != nil {
		t.Fatal("unsigned electronic document issued")
	}
	const reason = "Нет данных о зачислении"
	must(store.CertificateOrderCancel(ctx, 4, reason, "dean"))
	must(store.CertificateOrderCancel(ctx, 4, "Другой текст", "dean"))
	refused, err := store.CertificateOrderByID(ctx, 4)
	must(err)
	if refused.Status != statusCancelled || refused.CancelReason != reason {
		t.Fatal("student journal lost the refusal")
	}
	var actor string
	must(db.Raw("SELECT pickup_actor FROM certificate_tasks WHERE order_id=2 AND pickup_pending").Scan(&actor).Error)
	if actor != clerk {
		t.Fatal("missing clerk receipt")
	}
	must(db.Exec("UPDATE certificate_tasks SET task_uuid=gen_random_uuid() WHERE order_id IN (2,3)").Error)
	const (
		id          = "00000000-0000-4000-8000-000000000002"
		refusedTask = "00000000-0000-4000-8000-000000000004"
	)
	var attempts atomic.Int32
	var awaitingSignature atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ID, ServiceID, VersionID                            int64
			Label                                               string
			TaskUUID, DeliveryMethod, PickupActor, CancelReason string
			ReadyAt, RefusedAt                                  *time.Time
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if body.ServiceID != 73001 || body.VersionID != 17 || body.Label != "Справка" {
			t.Error("missing service selection", body)
		}
		if r.URL.Path == "/internal/certificate-orders" {
			if body.ID == 5 {
				io.WriteString(w, `{"UUID":"00000000-0000-4000-8000-000000000005","Number":"44"}`)
				return
			}
			if body.ID == 4 {
				fmt.Fprintf(w, `{"UUID":"%s","Number":"43"}`, refusedTask)
			} else {
				fmt.Fprintf(w, `{"UUID":"%s","Number":"42"}`, id)
			}
			return
		}
		if body.ID == 4 {
			if r.URL.Path != "/internal/certificate-orders/refusal" || body.TaskUUID != refusedTask ||
				body.RefusedAt == nil || body.CancelReason != reason || body.DeliveryMethod != "electronic" {
				t.Error("wrong refusal data")
			}
			if attempts.Add(1) == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if body.ID == 5 {
			if r.URL.Path != "/internal/certificate-orders/ready" || body.ReadyAt == nil || body.DeliveryMethod != "electronic" {
				t.Error("electronic delivery bypassed signing")
			}
			awaitingSignature.Store(true)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if body.ReadyAt == nil || !body.ReadyAt.Equal(ready) || body.DeliveryMethod != "paper" {
			t.Error("wrong progress data")
		}
		switch body.ID {
		case 1:
			if body.TaskUUID != id || body.PickupActor != "00000000-0000-4000-8000-000000000001" || r.URL.Path != "/internal/certificate-orders/pickup" {
				t.Error("wrong student pickup")
			}
		case 2:
			if body.PickupActor != clerk || r.URL.Path != "/internal/certificate-orders/pickup" {
				t.Error("wrong clerk pickup")
			}
		case 3:
			if r.URL.Path != "/internal/certificate-orders/ready" {
				t.Error("ready order closed")
			}
		default:
			t.Error("unexpected order")
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()
	done := make(chan struct{})
	go func() { defer close(done); store.RunDelivery(ctx, server.URL, "test", slog.Default()) }()
	defer func() { cancel(); <-done }()
	retryScheduled := false
	for ctx.Err() == nil {
		if attempts.Load() == 1 && !retryScheduled {
			// Advance the retry deadline without waiting out the worker lease.
			res := db.Exec("UPDATE certificate_tasks SET retry_at=now() WHERE order_id=4 AND refusal_pending_at IS NOT NULL AND retry_at>now()")
			must(res.Error)
			retryScheduled = res.RowsAffected == 1
		}
		var delivered bool
		must(db.Raw("SELECT bool_and(NOT pickup_pending AND NOT ready_pending AND refusal_pending_at IS NULL AND task_uuid IS NOT NULL AND (order_id<>1 OR task_uuid=?)) FROM certificate_tasks", id).Scan(&delivered).Error)
		if delivered {
			if !retryScheduled || attempts.Load() != 2 {
				t.Fatal("refusal was not retried")
			}
			orders, err := store.CertificateOrderFetchByStudent(ctx, 5)
			must(err)
			if !awaitingSignature.Load() || len(orders) != 5 || orders[4].ID != 1 || orders[4].TaskNumber != "42" || orders[1].TaskNumber != "43" || orders[0].TaskNumber != "44" {
				t.Fatal("incorrect task numbers in student journal")
			}
			return
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatal("certificate events not delivered")
}
