package inbox

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestMaxSubscription(t *testing.T) {
	const hook = "https://portal.example.test/hooks/max"
	var exists, success atomic.Bool
	var registrations atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/subscriptions" || r.Header.Get("Authorization") != "test" {
			t.Error("unexpected request")
		}
		if r.Method == http.MethodGet {
			if exists.Load() {
				fmt.Fprintf(w, `{"subscriptions":[{"url":"%s","update_types":["bot_stopped","bot_started"]}]}`, hook)
			} else {
				fmt.Fprintf(w, `{"subscriptions":[{"url":"%s","update_types":["bot_started"]},{"url":"https://other.invalid","update_types":["bot_started","bot_stopped"]}]}`, hook)
			}
			return
		}
		var req struct {
			URL, Secret string
			Events      []string `json:"update_types"`
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || req.URL != hook || req.Secret != "secret" || !slices.Equal(req.Events, []string{"bot_started", "bot_stopped"}) {
			t.Error("unexpected subscription")
		}
		registrations.Add(1)
		fmt.Fprintf(w, `{"success":%t}`, success.Load())
	}))
	defer api.Close()
	b := &maxBot{base: api.URL, token: "test", hook: hook, secret: "secret"}
	b.checkSubscription(t.Context(), true)
	if b.ready.Load() {
		t.Fatal("enabled without a subscription")
	}
	success.Store(true)
	b.checkSubscription(t.Context(), false)
	if !b.ready.Load() {
		t.Fatal("registration did not enable linking")
	}
	success.Store(false)
	exists.Store(true)
	b.checkSubscription(t.Context(), true)
	b.checkSubscription(t.Context(), false)
	if !b.ready.Load() || registrations.Load() != 3 {
		t.Fatal("existing subscription lost or needlessly refreshed")
	}
	exists.Store(false)
	b.checkSubscription(t.Context(), false)
	if b.ready.Load() || registrations.Load() != 4 {
		t.Fatal("lost subscription not detected")
	}
	exists.Store(true)
	b.checkSubscription(t.Context(), true)
	b.checkSubscription(t.Context(), false)
	if b.ready.Load() || registrations.Load() != 6 {
		t.Fatal("matching URL bypassed secret registration after a restart")
	}
}

func TestMaxLinkVersions(t *testing.T) {
	dsn := os.Getenv("NOTIFICATION_TEST_DSN")
	if dsn == "" {
		t.Skip("requires isolated test database")
	}
	db, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	defer db.Exec("DELETE FROM notification_link_tokens WHERE recipient=$1", alice)
	var lookups atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/me" {
			t.Error("unexpected MAX request")
		}
		lookups.Add(1)
		fmt.Fprint(w, `{"username":"test_bot"}`)
	}))
	defer api.Close()
	s := &Server{DB: db, Reader: "read", bot: &maxBot{base: api.URL}}
	call := func(action, version string, want connect.Code) map[string]any {
		t.Helper()
		msg, err := structpb.NewStruct(map[string]any{"action": action, "channel": "max", "version": version})
		if err != nil {
			t.Fatal(err)
		}
		res, err := s.settings(t.Context(), forUser(alice, msg))
		if err != nil {
			if want == 0 || connect.CodeOf(err) != want {
				t.Fatal(err)
			}
			return nil
		}
		if want != 0 {
			t.Fatal("expected error", want)
		}
		return res.Msg.AsMap()
	}
	call("start", "", connect.CodeFailedPrecondition)
	if data := call("get", "", 0); data["maxEnabled"] != false || data["maxPending"] != nil || lookups.Load() != 0 {
		t.Fatal("link created without webhook")
	}
	s.bot.ready.Store(true)
	first := call("start", "", 0)
	if !strings.HasPrefix(first["link"].(string), "https://max.ru/test_bot?start=") {
		t.Fatal("missing link")
	}
	call("start", "", connect.CodeResourceExhausted)
	reloaded := call("get", "", 0)
	if reloaded["maxRetryIn"].(float64) <= 0 || reloaded["maxExpiresIn"].(float64) <= 0 || reloaded["link"] != nil || lookups.Load() != 1 {
		t.Fatal("lost cooldown or repeated /me")
	}
	if _, err := db.Exec("UPDATE notification_link_tokens SET created_at=now()-interval '2 minutes' WHERE recipient=$1", alice); err != nil {
		t.Fatal(err)
	}
	second := call("start", "", 0)
	stale := call("cancel", first["maxVersion"].(string), 0)
	if stale["stale"] != true || stale["maxVersion"] != second["maxVersion"] || stale["maxPending"] != true {
		t.Fatal("stale tab cancelled a newer request")
	}
	current := call("cancel", second["maxVersion"].(string), 0)
	if current["maxPending"] != nil || current["maxRetryIn"] == nil {
		t.Fatal("cancel failed or cleared cooldown")
	}
	if _, err := db.Exec("UPDATE notification_link_tokens SET address='725',challenge=$2,attempts=0 WHERE recipient=$1", alice, s.digest("725:123456")); err != nil {
		t.Fatal(err)
	}
	if err := s.maxStatus(t.Context(), "725", time.Now(), "bot_stopped"); err != nil {
		t.Fatal(err)
	}
	if err := s.confirm(t.Context(), alice, "max", "123456"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("unused code survived bot_stopped", err)
	}
}

func TestMaxDeliveryLimitsAndStop(t *testing.T) {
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
	var calls atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		switch r.URL.Query().Get("user_id") {
		case "721":
			w.Header().Set("Retry-After", "300")
			w.WriteHeader(429)
		case "722":
			w.WriteHeader(403)
			fmt.Fprint(w, `{"code":"chat.denied","message":"private reason"}`)
		default:
			t.Error("unexpected dialog")
		}
	}))
	defer api.Close()
	s := &Server{DB: db, Reader: "read", limit: 5, bot: &maxBot{base: api.URL, secret: "test"}}
	key := s.digest("max-rate:721")
	defer db.Exec("DELETE FROM notification_max_limits WHERE address_hash IN ($1,$2)", key, s.digest("max-rate:722"))
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`WITH linked AS (INSERT INTO notification_channels(recipient,channel,address) VALUES
 ($1,'max','721'),($2,'max','722') RETURNING recipient,channel)
 INSERT INTO notification_preferences(recipient,channel,source) SELECT recipient,channel,'tasks' FROM linked`, alice, bob)
	publish := func(user, event string) int64 {
		t.Helper()
		id, err := s.publish(t.Context(), "tasks", "test", &pb.PublishRequest{RecipientUuid: user, EventKey: event, TargetId: "1", Kind: pb.InboxKind_INBOX_KIND_TASK_REGISTERED, OccurredAt: timestamppb.Now()})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	run := func() {
		t.Helper()
		if found, err := s.deliver(t.Context(), "max"); err != nil || !found {
			t.Fatal(found, err)
		}
	}
	check := func(id int64, status string, attempts int, reason string) {
		t.Helper()
		var got string
		var n int
		var label string
		if err := db.QueryRow("SELECT status,attempts,coalesce(last_error,'') FROM notification_deliveries WHERE inbox_id=$1", id).Scan(&got, &n, &label); err != nil || got != status || n != attempts || label != reason {
			t.Fatal(id, got, n, label, err)
		}
	}
	first := publish(alice, "first")
	run()
	check(first, "pending", 1, "rate_limited")
	var deferred bool
	if err := db.QueryRow("SELECT next_at>now()+interval '200 seconds' FROM notification_deliveries WHERE inbox_id=$1", first).Scan(&deferred); err != nil || !deferred {
		t.Fatal("Retry-After ignored", err)
	}
	second := publish(alice, "blocked")
	run()
	check(second, "pending", 0, "")
	third := publish(bob, "forbidden")
	run()
	check(third, "cancelled", 1, "chat_denied")
	if calls.Load() != 2 {
		t.Fatal("wrong number of attempts", calls.Load())
	}
	notify := func(event string, at int64) {
		t.Helper()
		r := httptest.NewRequest("POST", "/hooks/max", strings.NewReader(fmt.Sprintf(`{"update_type":"%s","timestamp":%d,"user":{"user_id":721}}`, event, at)))
		r.Header.Set("X-Max-Bot-Api-Secret", "test")
		w := httptest.NewRecorder()
		s.webhook(w, r)
		if w.Code != 200 {
			t.Fatal(w.Code)
		}
	}
	now := time.Now().UnixMilli()
	notify("bot_stopped", now)
	notify("bot_started", now-1)
	check(first, "cancelled", 1, "bot_stopped")
	check(second, "cancelled", 0, "bot_stopped")
	paused := publish(alice, "paused")
	var n int
	if err := db.QueryRow("SELECT count(*) FROM notification_deliveries WHERE inbox_id=$1", paused).Scan(&n); err != nil || n != 0 {
		t.Fatal("enqueued while paused", n, err)
	}
	notify("bot_started", now+1)
	notify("bot_stopped", now)
	check(publish(alice, "resumed"), "pending", 0, "")
}
