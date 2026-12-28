package inbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"dvgmu/notification/internal/utils"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type testMailbox struct {
	messages []utils.Message
	fail     bool
}

func (m *testMailbox) Send(_ context.Context, msg utils.Message) error {
	if m.fail {
		return errors.New("offline")
	}
	m.messages = append(m.messages, msg)
	return nil
}

func TestChannelValidation(t *testing.T) {
	if !utils.ValidEmail("student@example.org") || utils.ValidEmail("a@example.org\r\nBcc: other@example.org") || utils.ValidEmail("invalid") {
		t.Fatal("email validation")
	}
	s := &Server{bot: &maxBot{secret: "testing"}}
	r := httptest.NewRequest("POST", "/hooks/max", strings.NewReader("{}"))
	w := httptest.NewRecorder()
	s.webhook(w, r)
	if w.Code != http.StatusForbidden {
		t.Fatal("accepted unsigned webhook")
	}
}

func TestDeliveryPostgres(t *testing.T) {
	dsn := os.Getenv("NOTIFICATION_TEST_DSN")
	if dsn == "" {
		t.Skip("requires isolated test database")
	}
	db, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := t.Context()
	const user = "ca1340b3-fda0-4011-8c11-b52244dc62df"
	defer db.Exec("DELETE FROM inbox WHERE recipient=$1", user)
	defer db.Exec("DELETE FROM notification_channels WHERE recipient=$1", user)
	defer db.Exec("DELETE FROM notification_link_tokens WHERE recipient=$1", user)
	box := &testMailbox{}
	codes := make(chan string, 2)
	digits := regexp.MustCompile("[0-9]{6}")
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "test-token" || r.URL.RequestURI() != "/messages?user_id=123" {
			t.Error("unexpected MAX request")
		}
		var msg struct{ Text string }
		if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
			t.Error(err)
		}
		codes <- digits.FindString(msg.Text)
		w.WriteHeader(200)
	}))
	defer api.Close()
	s := &Server{DB: db, Reader: "read", email: box, limit: 3, portal: "https://example.test",
		bot: &maxBot{base: api.URL, name: "test", secret: "secret", token: "test-token"}}
	s.bot.ready.Store(true)
	call := func(fields map[string]any) map[string]any {
		t.Helper()
		msg, err := structpb.NewStruct(fields)
		if err != nil {
			t.Fatal(err)
		}
		res, err := s.settings(ctx, forUser(user, msg))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.AsMap()
	}
	call(map[string]any{"action": "start", "channel": "email", "address": "test@example.org"})
	code := digits.FindString(box.messages[0].Body)
	if code == "" || s.confirm(ctx, user, "email", "bad") == nil {
		t.Fatal("email challenge")
	}
	call(map[string]any{"action": "confirm", "channel": "email", "code": code})
	if s.confirm(ctx, user, "email", code) == nil {
		t.Fatal("token reused")
	}
	defer db.Exec("DELETE FROM notification_max_limits WHERE address_hash=$1", s.digest("max-rate:123"))
	pending := call(map[string]any{"action": "start", "channel": "max"})
	link := pending["link"].(string)
	payload := strings.TrimPrefix(link, "https://max.ru/test?start=")
	for range 2 {
		body := fmt.Sprintf(`{"update_type":"bot_started","user":{"user_id":123},"payload":"%s"}`, payload)
		r := httptest.NewRequest("POST", "/hooks/max", strings.NewReader(body))
		r.Header.Set("X-Max-Bot-Api-Secret", "secret")
		w := httptest.NewRecorder()
		s.webhook(w, r)
		if w.Code != 200 {
			t.Fatal(w.Code)
		}
	}
	if len(codes) != 1 {
		t.Fatal("expected one challenge")
	}
	linked := call(map[string]any{"action": "confirm", "channel": "max", "code": <-codes})
	for _, ch := range []string{"email", "max"} {
		call(map[string]any{"action": "toggle", "channel": ch, "source": "tasks", "enabled": true})
	}
	for _, action := range []string{"cancel", "disconnect"} {
		stale := call(map[string]any{"action": action, "channel": "max", "version": pending["maxVersion"]})
		if stale["stale"] != true || stale["max"] != "123" || stale["max_tasks"] != true {
			t.Fatal("stale tab removed a verified channel or preference")
		}
	}
	var id int64
	for range 2 {
		id, err = s.publish(ctx, "tasks", "<test>", &pb.PublishRequest{RecipientUuid: user,
			EventKey: "test", TargetId: "1", Kind: pb.InboxKind_INBOX_KIND_TASK_RESULT, OccurredAt: timestamppb.New(time.Now())})
		if err != nil {
			t.Fatal(err)
		}
	}
	run := func(channel string) {
		t.Helper()
		if found, err := s.deliver(ctx, channel); err != nil || !found {
			t.Fatal(channel, found, err)
		}
	}
	box.fail = true
	run("email")
	box.fail = false
	if _, err := db.Exec("UPDATE notification_deliveries SET next_at=now() WHERE inbox_id=$1", id); err != nil {
		t.Fatal(err)
	}
	run("email")
	if len(box.messages) != 2 || !strings.Contains(box.messages[1].Body, "&lt;test&gt;") {
		t.Fatal("unexpected mail")
	}
	call(map[string]any{"action": "disconnect", "channel": "max", "version": linked["maxVersion"]})
	run("max")
	var count int
	err = db.QueryRow(`SELECT count(*) FROM notification_deliveries WHERE inbox_id=$1 AND
 ((channel='max' AND status='cancelled') OR (channel='email' AND status='sent' AND attempts=2))`, id).Scan(&count)
	if err != nil || count != 2 || len(codes) != 0 {
		t.Fatal(count, err)
	}
}

func TestEmailRecipients(t *testing.T) {
	box := &testMailbox{}
	s := &Server{email: box}
	for _, address := range []string{"me@example.org", "other@example.net"} {
		if err := s.sendMail(t.Context(), address, "test", "test"); err != nil {
			t.Fatal(err)
		}
	}
	if len(box.messages) != 2 || box.messages[1].Recipient != "other@example.net" {
		t.Fatal("wrong recipient")
	}
	if err := s.sendMail(t.Context(), "invalid", "test", "test"); err == nil || len(box.messages) != 2 {
		t.Fatal("accepted invalid recipient")
	}
}

func TestMailFailureRedactsProviderReply(t *testing.T) {
	reply := &textproto.Error{Code: 535, Msg: "private@example.org"}
	err := mailFailure(fmt.Errorf("%w: %w", utils.ErrSendEmail, reply))
	if !strings.Contains(err.Error(), "авторизацию") || strings.Contains(err.Error(), reply.Msg) {
		t.Fatal("expected a safe SMTP authentication error")
	}
}

func TestSMTPAccessDenied(t *testing.T) {
	err := mailFailure(&textproto.Error{Code: 535, Msg: "This user does not have access rights to this service"})
	if !strings.Contains(err.Error(), "запретил доступ") {
		t.Fatal("expected a service access error")
	}
}
