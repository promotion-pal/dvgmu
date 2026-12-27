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
	"strconv"
	"time"
)

type maxBot struct {
	base, token, name, secret, hook string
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
		return fmt.Errorf("MAX HTTP %d", res.StatusCode)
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

func (b *maxBot) subscribe() {
	for {
		var reply struct{ Success bool }
		err := b.call(context.Background(), "/subscriptions", map[string]any{
			"url": b.hook, "secret": b.secret, "update_types": []string{"bot_started"},
		}, &reply)
		if err == nil && reply.Success {
			return
		}
		slog.Warn("MAX subscription failed, retrying in one minute")
		time.Sleep(time.Minute)
	}
}

func (b *maxBot) send(ctx context.Context, id, text string) error {
	return b.call(ctx, "/messages?user_id="+id, map[string]string{"text": text}, nil)
}

var linkPattern = regexp.MustCompile("^[a-f0-9]{48}$")

func (s *Server) webhook(w http.ResponseWriter, r *http.Request) {
	if s.bot == nil || s.bot.secret == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Max-Bot-Api-Secret")), []byte(s.bot.secret)) != 1 {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	var event struct {
		Type string `json:"update_type"`
		Payload string
		User struct {
			ID int64 `json:"user_id"`
		}
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(&event) != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if event.Type != "bot_started" || event.User.ID <= 0 || !linkPattern.MatchString(event.Payload) {
		return
	}
	id := strconv.FormatInt(event.User.ID, 10)
	// Retried webhooks must never change the code or reassign a pending link.
	seed := s.digest("max:"+event.Payload+":"+id)
	code := fmt.Sprintf("%06d", binary.BigEndian.Uint32(seed)%1000000)
	ctx := r.Context()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback()
	var user string
	err = tx.QueryRowContext(ctx, `UPDATE notification_link_tokens SET address=$1,challenge=$2
 WHERE channel='max' AND attempts<5 AND digest=$3 AND address='' AND created_at>now()-interval '10 minutes'
 RETURNING recipient`, id, s.digest(id+":"+code), s.digest(event.Payload)).Scan(&user)
	if err == sql.ErrNoRows {
		return
	}
	if err != nil || s.bot.send(ctx, id, "Код для подключения уведомлений ДВГМУ: "+code+". Введите его в личном кабинете. Никому не сообщайте код.") != nil || tx.Commit() != nil {
		w.WriteHeader(503)
	}
}
