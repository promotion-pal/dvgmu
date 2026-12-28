package inbox

import (
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestCertificateRefusalCancelsDelivery(t *testing.T) {
	dsn := os.Getenv("NOTIFICATION_TEST_DSN")
	if dsn == "" {
		t.Skip("requires isolated test database")
	}
	db, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	defer db.Exec("DELETE FROM inbox WHERE recipient IN ($1,$2)", alice, bob)
	defer db.Exec("DELETE FROM notification_channels WHERE recipient IN ($1,$2)", alice, bob)
	ctx := t.Context()
	if _, err := db.ExecContext(ctx, `WITH linked AS (
 INSERT INTO notification_channels(recipient,channel,address) VALUES
 ($1,'max','751'),($1,'email','alice@example.invalid'),($2,'max','752')
 RETURNING recipient,channel)
 INSERT INTO notification_preferences(recipient,channel,source)
 SELECT recipient,channel,source FROM linked CROSS JOIN (VALUES ('certificates'),('tasks')) p(source)`, alice, bob); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.RequestURI() != "/messages?user_id=751" {
			t.Error("unexpected MAX recipient")
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer api.Close()
	s := &Server{DB: db, Reader: "read", Publishers: map[string]string{"certificates": "write", "tasks": "write"},
		email: &testMailbox{}, bot: &maxBot{base: api.URL}, limit: 3}
	defer db.Exec("DELETE FROM notification_max_limits WHERE address_hash=$1", s.digest("max-rate:751"))
	publish := func(user, key, order string, kind pb.InboxKind, at time.Time) int64 {
		t.Helper()
		req := connect.NewRequest(&pb.PublishRequest{RecipientUuid: user, Kind: kind, EventKey: key + ":" + order,
			TargetId: order, OccurredAt: timestamppb.New(at)})
		req.Header().Set("Authorization", "Bearer write")
		r, err := s.Publish(ctx, req)
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg.Id
	}
	check := func(id int64, channel, want string, attempts int) {
		t.Helper()
		var got string
		var n int
		err := db.QueryRowContext(ctx, "SELECT status,attempts FROM notification_deliveries WHERE inbox_id=$1 AND channel=$2", id, channel).Scan(&got, &n)
		if err != nil || got != want || n != attempts {
			t.Fatalf("delivery %d/%s: got %s/%d, want %s/%d: %v", id, channel, got, n, want, attempts, err)
		}
	}
	const (
		ready    = pb.InboxKind_INBOX_KIND_CERTIFICATE_READY
		reminder = pb.InboxKind_INBOX_KIND_CERTIFICATE_REMINDER
		refused  = pb.InboxKind_INBOX_KIND_CERTIFICATE_REFUSED
	)
	now := time.Now()
	before := now.Add(-4 * 24 * time.Hour)
	first := publish(alice, "ready", "1", ready, before)
	for _, channel := range []string{"max", "email"} {
		if found, err := s.deliver(ctx, channel); err != nil || !found {
			t.Fatal(channel, found, err)
		}
	}
	check(first, "max", "pending", 1)
	second := publish(alice, "reminder", "1", reminder, before.AddDate(0, 0, 3))
	rejection := publish(alice, "refused", "1", refused, now)
	check(first, "max", "cancelled", 1)
	check(first, "email", "sent", 1)
	check(second, "max", "cancelled", 0)
	check(second, "email", "cancelled", 0)
	check(rejection, "max", "pending", 0)
	if _, err := db.ExecContext(ctx, `UPDATE notification_deliveries
 SET next_at=CASE WHEN inbox_id=$1 THEN now()+interval '1 hour' ELSE now() END
 WHERE inbox_id IN ($1,$2,$3)`, rejection, first, second); err != nil {
		t.Fatal(err)
	}
	if found, err := s.deliver(ctx, "max"); err != nil || found || calls.Load() != 1 {
		t.Fatal("obsolete retry", found, err, calls.Load())
	}
	if publish(alice, "ready", "1", ready, before) != first {
		t.Fatal("duplicate revived")
	}
	page, err := s.InboxFetch(ctx, forUser(alice, &pb.InboxFetchRequest{}))
	if err != nil || len(page.Msg.Items) != 3 || page.Msg.Unread != 3 {
		t.Fatal("lost history", page, err)
	}

	otherOrder := publish(alice, "ready", "2", ready, before)
	otherUser := publish(bob, "ready", "3", ready, before)
	otherSource := publish(alice, "registered", "3", pb.InboxKind_INBOX_KIND_TASK_REGISTERED, before)
	publish(alice, "refused", "3", refused, now)
	check(publish(alice, "ready", "3", ready, before), "max", "cancelled", 0)
	check(publish(alice, "reminder", "3", reminder, now.AddDate(0, 0, 1)), "max", "cancelled", 0)
	for _, id := range []int64{otherOrder, otherUser, otherSource} {
		check(id, "max", "pending", 0)
	}
}
