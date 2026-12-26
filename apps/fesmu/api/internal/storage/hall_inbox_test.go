package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
	"github.com/google/uuid"
)

func TestHallInbox(t *testing.T) {
	db, _ := certificateTestDB(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(q string, args ...any) { t.Helper(); must(db.Exec(q, args...).Error) }
	files, err := filepath.Glob("../../migrations/infrastructure/*_hall*.sql")
	must(err)
	for _, file := range files {
		raw, err := os.ReadFile(file)
		must(err)
		up, _, _ := strings.Cut(string(raw), "-- +goose Down")
		exec(up)
	}
	applicant, reviewer, other := uuid.NewString(), uuid.NewString(), uuid.NewString()
	mdm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/internal/v1/groups/7/members":
			if r.Header.Get("Authorization") != "Bearer test" {
				http.Error(w, "denied", 403)
				return
			}
			fmt.Fprintf(w, `{"userUuids":[%q,%q]}`, reviewer, other)
		case "/contract.service.UserService/UserFetchByUUID":
			var req struct{ Uuid string }
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Error(err)
				return
			}
			perms := "[]"
			if req.Uuid == reviewer {
				perms = `["halls.post"]`
			}
			fmt.Fprintf(w, `{"user":{"uuid":%q,"status":"USER_STATUS_ACTIVE"},"effectivePermissions":%s}`, req.Uuid, perms)
		default:
			http.NotFound(w, r)
		}
	}))
	defer mdm.Close()
	store := HallStorageNew(db)
	store.ConfigureGroups(mdm.URL, "test")
	pool, err := db.DB()
	must(err)
	exec(`INSERT INTO inbox_outbox VALUES ('ready:1','1',now(),now(),0)`)
	exec(`UPDATE hall_settings SET rules=?::jsonb`, fmt.Sprintf(`{"defaults":{"reviewers":[%q],"reviewerGroups":["7"]}}`, reviewer))
	exec(`INSERT INTO halls(id,name,tone) VALUES(999,'test','sky')`)
	add := func(id int, owner string) {
		exec(`INSERT INTO hall_bookings(id,hall_id,date,time_start,time_end,title,status,applicant_id)
 VALUES(?,999,'2099-12-26','11:00','12:00','private','PENDING',?)`, id, owner)
	}
	var sent []*pb.PublishRequest
	w := inboxdelivery.Worker{Source: "halls", DB: pool, Resolve: store.HallAlerts, Token: os.Getenv("INBOX_TEST_HALLS")}
	w.Client = stubPublisher{func(m *pb.PublishRequest) error {
		sent = append(sent, m)
		return nil
	}}
	if w.Token != "" {
		w.Client = rpc.NewInboxPublisherServiceClient(http.DefaultClient, os.Getenv("INBOX_TEST_URL"))
		w.Resolve = func(ctx context.Context, e inboxdelivery.Event) ([]*pb.PublishRequest, error) {
			msgs, err := store.HallAlerts(ctx, e)
			sent = append(sent, msgs...)
			return msgs, err
		}
	}
	check := func(id int, user string, kind pb.InboxKind) {
		t.Helper()
		sent = nil
		ok, err := w.Next(t.Context())
		must(err)
		if !ok {
			t.Fatal("missing event")
		}
		if user == "" && len(sent) == 0 {
			return
		}
		if len(sent) != 1 || sent[0].Kind != kind || sent[0].RecipientUuid != user || sent[0].TargetId != fmt.Sprint(id) {
			t.Fatalf("expected %v for %s got %v", kind, user, sent)
		}
	}
	add(901, applicant)
	check(901, reviewer, pb.InboxKind_INBOX_KIND_HALL_PENDING)
	exec("UPDATE hall_bookings SET status='APPROVED' WHERE id=901")
	check(901, applicant, pb.InboxKind_INBOX_KIND_HALL_APPROVED)
	exec(`INSERT INTO hall_schedule_conflicts(booking_id,event_id,start_minute,end_minute) VALUES(901,'class',660,720)`)
	check(901, reviewer, pb.InboxKind_INBOX_KIND_HALL_CONFLICT)
	exec("UPDATE hall_bookings SET status='CANCELLED',cancelled_by=? WHERE id=901", reviewer)
	check(901, applicant, pb.InboxKind_INBOX_KIND_HALL_CANCELLED)
	add(902, applicant)
	exec("UPDATE hall_bookings SET status='REJECTED' WHERE id=902")
	check(902, "", 0)
	check(902, applicant, pb.InboxKind_INBOX_KIND_HALL_REJECTED)
	add(903, applicant)
	check(903, reviewer, pb.InboxKind_INBOX_KIND_HALL_PENDING)
	exec("UPDATE hall_bookings SET status='CANCELLED',cancelled_by=? WHERE id=903", applicant)
	check(903, reviewer, pb.InboxKind_INBOX_KIND_HALL_WITHDRAWN)
	add(904, "")
	check(904, reviewer, pb.InboxKind_INBOX_KIND_HALL_PENDING)
	exec("UPDATE hall_bookings SET status='APPROVED' WHERE id=904")
	check(904, "", 0)
	add(905, applicant)
	exec(`UPDATE hall_settings SET rules='{}'`)
	check(905, "", 0)
	var count int
	must(pool.QueryRow("SELECT count(*) FROM inbox_outbox").Scan(&count))
	if count != 1 {
		t.Fatal("certificate lost")
	}
}
