package inbox

import (
	"bytes"
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"sync/atomic"
	"time"
)

type maxBot struct {
	base, token, name, secret, hook string
	ready                           atomic.Bool
}

type maxError struct {
	status     int
	denied     bool
	retryAfter time.Duration
}

func (e *maxError) Error() string { return fmt.Sprintf("MAX HTTP %d", e.status) }

func retryAfter(value string) time.Duration {
	if seconds, err := strconv.ParseUint(value, 10, 32); err == nil && seconds > 0 {
		return time.Duration(seconds) * time.Second
	}
	if at, err := http.ParseTime(value); err == nil && at.After(time.Now()) {
		return time.Until(at)
	}
	return 30 * time.Second
}

func (b *maxBot) call(ctx context.Context, path string, data, result any) error {
	method := http.MethodGet
	var body bytes.Buffer
	if data != nil {
		method = http.MethodPost
		if err := json.NewEncoder(&body).Encode(data); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, b.base+path, &body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", b.token)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		failure := &maxError{status: res.StatusCode}
		switch res.StatusCode {
		case http.StatusForbidden:
			var reply struct{ Code string }
			failure.denied = json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&reply) == nil && reply.Code == "chat.denied"
		case http.StatusTooManyRequests:
			failure.retryAfter = retryAfter(res.Header.Get("Retry-After"))
		}
		return failure
	}
	if result != nil {
		return json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(result)
	}
	_, err = io.Copy(io.Discard, io.LimitReader(res.Body, 65536))
	return err
}

func (b *maxBot) username(ctx context.Context) (string, error) {
	name := b.name
	if name == "" {
		var me struct{ Username string }
		if err := b.call(ctx, "/me", nil, &me); err != nil {
			return "", err
		}
		name = me.Username
	}
	if !regexp.MustCompile("^[A-Za-z0-9_-]+$").MatchString(name) {
		return "", fmt.Errorf("invalid MAX username")
	}
	return name, nil
}

func (b *maxBot) checkSubscription(ctx context.Context, startup bool) {
	var list struct {
		Subscriptions []struct {
			URL    string
			Events []string `json:"update_types"`
		}
	}
	err := b.call(ctx, "/subscriptions", nil, &list)
	if err == nil {
		active := false
		for _, sub := range list.Subscriptions {
			if sub.URL == b.hook && slices.Contains(sub.Events, "bot_started") && slices.Contains(sub.Events, "bot_stopped") {
				active = true
				break
			}
		}
		// GET does not confirm the current webhook secret. Apply it once per process.
		if !active {
			b.ready.Store(false)
		} else if !startup && b.ready.Load() {
			return
		}
	}
	var reply struct{ Success bool }
	err = b.call(ctx, "/subscriptions", map[string]any{
		"url": b.hook, "secret": b.secret, "update_types": []string{"bot_started", "bot_stopped"},
	}, &reply)
	if err == nil && reply.Success {
		b.ready.Store(true)
		return
	}
	if failure, ok := err.(*maxError); ok && (failure.status == http.StatusUnauthorized || failure.status == http.StatusForbidden) {
		b.ready.Store(false)
	}
	slog.Warn("MAX subscription check failed, retrying in one minute")
}

func (s *Server) subscribe() {
	for startup := true; ; startup = false {
		s.bot.checkSubscription(context.Background(), startup)
		if _, err := s.DB.Exec("DELETE FROM notification_max_limits WHERE next_at < now()-interval '1 minute'"); err != nil {
			slog.Warn("MAX rate limit cleanup failed")
		}
		time.Sleep(time.Minute)
	}
}

var linkPattern = regexp.MustCompile("^[a-f0-9]{48}$")

func (s *Server) webhook(w http.ResponseWriter, r *http.Request) {
	if s.bot == nil || s.bot.secret == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Max-Bot-Api-Secret")), []byte(s.bot.secret)) != 1 {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	var event struct {
		Type      string `json:"update_type"`
		Timestamp int64
		Payload   string
		User      struct {
			ID int64 `json:"user_id"`
		}
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(&event) != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if event.User.ID <= 0 || (event.Type != "bot_started" && event.Type != "bot_stopped") {
		return
	}
	ctx := r.Context()
	id := strconv.FormatInt(event.User.ID, 10)
	if event.Timestamp > 0 {
		reason := ""
		if event.Type == "bot_stopped" {
			reason = "bot_stopped"
		}
		if err := s.maxStatus(ctx, id, time.UnixMilli(event.Timestamp), reason); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
	}
	if event.Type != "bot_started" || !linkPattern.MatchString(event.Payload) {
		return
	}
	// Retried webhooks must never change the code or reassign a pending link.
	seed := s.digest("max:" + event.Payload + ":" + id)
	code := fmt.Sprintf("%06d", binary.BigEndian.Uint32(seed)%1000000)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	defer tx.Rollback()
	var user string
	err = tx.QueryRowContext(ctx, `SELECT recipient FROM notification_link_tokens
 WHERE channel='max' AND attempts<5 AND digest=$1 AND address='' AND created_at>now()-interval '10 minutes'
 FOR UPDATE`, s.digest(event.Payload)).Scan(&user)
	if err == sql.ErrNoRows {
		return
	}
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	sendErr := s.sendMax(ctx, tx, id, "Код для подключения уведомлений ДВГМУ: "+code+". Введите его в личном кабинете. Никому не сообщайте код.", true)
	if sendErr == nil {
		_, err = tx.ExecContext(ctx, `UPDATE notification_link_tokens SET address=$1,challenge=$2
 WHERE channel='max' AND recipient=$3`, id, s.digest(id+":"+code), user)
	}
	if err != nil || tx.Commit() != nil || sendErr != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
	}
}

func (s *Server) maxStatus(ctx context.Context, id string, at time.Time, reason string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if reason != "" {
		// Wait for any in-flight confirmation code to be recorded before revoking it.
		if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,1))", id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE notification_link_tokens SET attempts=5
 WHERE channel='max' AND address=$1 AND date_trunc('milliseconds',created_at)<=$2`, id, at); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `WITH changed AS (
 UPDATE notification_channels SET bot_event_at=$2,paused_at=CASE WHEN $3<>'' THEN $2::timestamptz END
 WHERE channel='max' AND address=$1 AND date_trunc('milliseconds',verified_at)<=$2
 AND (bot_event_at IS NULL OR bot_event_at<$2)
 RETURNING recipient,verified_at)
 UPDATE notification_deliveries d SET status='cancelled',last_error=$3
 FROM changed c JOIN inbox i ON i.recipient=c.recipient
 WHERE $3<>'' AND d.channel='max' AND d.inbox_id=i.id AND d.verified_at=c.verified_at AND d.status='pending'`, id, at, reason)
	if err != nil {
		return err
	}
	return tx.Commit()
}
