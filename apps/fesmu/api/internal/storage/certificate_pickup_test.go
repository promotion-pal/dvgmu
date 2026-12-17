package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestPaperPickupBeforeRegistration(t *testing.T) {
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
	defer pool.Close()
	pool.SetMaxOpenConns(1)
	schema := fmt.Sprintf("pickup_%d", time.Now().UnixNano())
	must(db.Exec("CREATE SCHEMA " + schema).Error)
	defer db.Exec("DROP SCHEMA " + schema + " CASCADE")
	must(db.Exec("SET search_path TO " + schema).Error)
	files, err := filepath.Glob("../../migrations/infrastructure/*_certificate_*.sql")
	must(err)
	for _, file := range files {
		raw, err := os.ReadFile(file)
		must(err)
		must(db.Exec(strings.Split(string(raw), "-- +goose Down")[0]).Error)
	}
	must(db.Exec(`INSERT INTO certificate_orders(student_mdm_id,student_name,type,status,ordered_by) VALUES(5,'test',6,3,'test');
 INSERT INTO certificate_tasks(order_id,author,label) VALUES(1,'00000000-0000-4000-8000-000000000001','Об обучении')`).Error)
	store := CertificateStorageNew(db)
	ctx, cancel := context.WithTimeout(t.Context(), 6*time.Second)
	defer cancel()
	must(store.ConfirmPaperPickup(ctx, 1, 6, "other", time.Now()))
	must(store.ConfirmPaperPickup(ctx, 1, 5, "student", time.Now()))
	must(store.ConfirmPaperPickup(ctx, 1, 5, "duplicate", time.Now()))
	order, err := store.CertificateOrderByID(ctx, 1)
	must(err)
	if order.Status != statusIssued || order.IssuedBy != "student" {
		t.Fatal(order)
	}
	const id = "00000000-0000-4000-8000-000000000002"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/internal/certificate-orders" {
			fmt.Fprintf(w, `{"UUID":"%s","Number":"42"}`, id)
			return
		}
		var body struct{ TaskUUID, DeliveryMethod string }
		if r.URL.Path != "/internal/certificate-orders/pickup" || json.NewDecoder(r.Body).Decode(&body) != nil || body.TaskUUID != id || body.DeliveryMethod != "paper" {
			t.Error("wrong pickup request")
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()
	done := make(chan struct{})
	go func() { defer close(done); store.RunDelivery(ctx, server.URL, "test", slog.Default()) }()
	defer func() { cancel(); <-done }()
	for ctx.Err() == nil {
		var delivered bool
		must(db.Raw("SELECT NOT pickup_pending AND task_uuid=? FROM certificate_tasks WHERE order_id=1", id).Scan(&delivered).Error)
		if delivered {
			return
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatal("pickup not delivered")
}
