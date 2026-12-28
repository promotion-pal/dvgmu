package inbox

import (
	"context"
	"database/sql"
	"encoding/hex"
	"fmt"
	"html"
	"log/slog"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"dvgmu/notification/internal/config"
	"dvgmu/notification/internal/utils"
)

func (s *Server) StartDelivery(cfg config.SMTPConfig) {
	env := os.Getenv
	s.portal = strings.TrimRight(env("PORTAL_PUBLIC_URL"), "/")
	website, err := url.Parse(s.portal)
	localPreview := s.portal == "http://localhost:18300" && env("MAX_ENABLED") != "true"
	if err != nil || (website.Scheme != "https" && !localPreview) || website.Hostname() == "" || website.User != nil || website.RawQuery != "" || website.Fragment != "" {
		if env("EMAIL_ENABLED") == "true" || env("MAX_ENABLED") == "true" {
			slog.Error("external delivery disabled: invalid PORTAL_PUBLIC_URL")
		}
		return
	}
	s.limit, _ = strconv.Atoi(env("DELIVERY_MAX_ATTEMPTS"))
	if s.limit < 1 || s.limit > 20 {
		s.limit = 5
	}
	if env("EMAIL_ENABLED") == "true" {
		mode := env("SMTP_TLS_MODE")
		local := mode == "local" && cfg.Password == "" && (cfg.Host == "mailpit" || cfg.Host == "localhost" || cfg.Host == "127.0.0.1")
		if cfg.Host != "" && utils.ValidEmail(cfg.From) && (mode == "" || mode == "starttls" || mode == "tls" || local) {
			p := utils.NewEmailProvider(cfg.Host, cfg.Port, cfg.From, cfg.Password, false)
			p.Username, p.Name, p.Mode = env("SMTP_USERNAME"), env("SMTP_FROM_NAME"), mode
			if p.Username == "" && cfg.Host == "smtp.yandex.ru" && strings.HasSuffix(strings.ToLower(cfg.From), "@yandex.ru") {
				p.Username, _, _ = strings.Cut(cfg.From, "@")
			}
			s.email = p
			go s.worker("email")
		} else {
			slog.Error("invalid email delivery configuration")
		}
	}
	if env("MAX_ENABLED") == "true" {
		b := &maxBot{base: "https://platform-api2.max.ru", token: env("MAX_BOT_TOKEN"), name: env("MAX_BOT_USERNAME"), secret: env("MAX_WEBHOOK_SECRET"), hook: env("MAX_WEBHOOK_URL")}
		if b.hook == "" {
			b.hook = s.portal + "/hooks/max"
		}
		if b.secret == "" {
			b.secret = hex.EncodeToString(s.digest("webhook:" + b.token))[:48]
		}
		hook, err := url.Parse(b.hook)
		if b.token == "" || err != nil || hook.Scheme != "https" || hook.Hostname() == "" || !regexp.MustCompile("^[a-zA-Z0-9-]{16,256}$").MatchString(b.secret) {
			slog.Error("invalid MAX configuration")
			return
		}
		s.bot = b
		go s.subscribe()
		go s.worker("max")
	}
}

func (s *Server) sendMail(ctx context.Context, address, title, body string) error {
	if !utils.ValidEmail(address) {
		return fmt.Errorf("recipient not permitted")
	}
	template := `<html lang="ru"><body style="background:#f2f5fa;padding:24px;font:16px Arial;color:#192f50">
<div style="background:white;max-width:540px;margin:auto;padding:28px;border-radius:16px">
<strong>ДВГМУ · Личный кабинет</strong><h2>%s</h2><p style="line-height:1.55">%s</p>
<a style="display:inline-block;background:#17488a;color:white;padding:12px 18px;border-radius:8px;text-decoration:none" href="%s/lk/notifications">Открыть уведомления</a>
<p style="color:#58667a;font-size:13px">Настройки рассылки доступны в личном кабинете.</p></div></body></html>`
	return s.email.Send(ctx, utils.Message{Channel: utils.ChannelEmail, Recipient: address, HTML: true,
		Subject: "ДВГМУ · " + title, Body: fmt.Sprintf(template, html.EscapeString(title), html.EscapeString(body), html.EscapeString(s.portal))})
}

func (s *Server) worker(channel string) {
	for {
		found, err := s.deliver(context.Background(), channel)
		if err != nil {
			slog.Warn("notification queue unavailable", "channel", channel)
			time.Sleep(10 * time.Second)
		} else if !found {
			time.Sleep(2 * time.Second)
		} else {
			time.Sleep(100 * time.Millisecond)
		}
	}
}

// Claim one job atomically. A crashed worker releases its lease after two minutes.
func (s *Server) deliver(ctx context.Context, channel string) (bool, error) {
	var id int64
	var attempt int
	var address, body, source string
	err := s.DB.QueryRowContext(ctx, `WITH job AS (
 SELECT inbox_id,channel FROM notification_deliveries
 WHERE status='pending' AND channel=$1 AND next_at<=now()
 ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED
), claimed AS (
 UPDATE notification_deliveries d SET attempts=d.attempts+1,next_at=now()+interval '2 minutes'
 FROM job WHERE d.inbox_id=job.inbox_id AND d.channel=job.channel RETURNING d.*
)
SELECT d.inbox_id,d.attempts,i.source,i.body,
 CASE WHEN p.source IS NOT NULL AND (i.archive_at IS NULL OR i.archive_at>now()) THEN coalesce(c.address,'') ELSE '' END
 FROM claimed d JOIN inbox i ON i.id=d.inbox_id
 LEFT JOIN notification_channels c ON c.recipient=i.recipient AND c.channel=d.channel AND c.verified_at=d.verified_at AND c.paused_at IS NULL
 LEFT JOIN notification_preferences p ON p.recipient=i.recipient AND p.source=i.source AND p.channel=d.channel`, channel).Scan(&id, &attempt, &source, &body, &address)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if source == "salaria" {
		body = "В личном кабинете обновлён расчётный листок."
	}
	if source == "schedula" {
		body = "В расписании есть изменения. Проверьте актуальные занятия в личном кабинете."
	}
	status, reason := "sent", ""
	delay := 30 * time.Second << min(attempt-1, 7)
	switch {
	case address == "" || (channel == "email" && !utils.ValidEmail(address)):
		status = "cancelled"
	case attempt > s.limit:
		status, reason = "failed", "lease_expired"
	case channel == "email":
		err = s.sendMail(ctx, address, "Новое уведомление", body)
	default:
		tx, beginErr := s.DB.BeginTx(ctx, nil)
		if beginErr != nil {
			return true, beginErr
		}
		defer tx.Rollback()
		started := time.Now()
		err = s.sendMax(ctx, tx, address, "ДВГМУ · "+body+"\n"+s.portal+"/lk/notifications", false)
		if commitErr := tx.Commit(); commitErr != nil {
			return true, commitErr
		}
		if limited, ok := err.(*maxDelay); ok {
			_, err = s.DB.ExecContext(ctx, `UPDATE notification_deliveries SET attempts=attempts-1,
 next_at=now()+$4*interval '1 second' WHERE inbox_id=$1 AND channel=$2 AND attempts=$3 AND status='pending'`,
				id, channel, attempt, limited.wait.Seconds())
			return true, err
		}
		if failure, ok := err.(*maxError); ok && failure.denied {
			return true, s.maxStatus(ctx, address, started, "chat_denied")
		}
	}
	if err != nil {
		status, reason = "pending", "provider_error"
		if failure, ok := err.(*maxError); ok {
			switch failure.status {
			case 429:
				delay, reason = failure.retryAfter, "rate_limited"
			case 403:
				status, reason = "failed", "max_forbidden"
			}
		}
		if attempt >= s.limit {
			status = "failed"
		}
		slog.Warn("external notification failed", "channel", channel, "id", id, "attempt", attempt, "reason", reason)
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE notification_deliveries SET status=$4,last_error=nullif($5,''),
 sent_at=CASE WHEN $4='sent' THEN now() END,next_at=now()+$6*interval '1 second'
 WHERE inbox_id=$1 AND channel=$2 AND attempts=$3 AND status='pending'`, id, channel, attempt, status, reason, delay.Seconds())
	return true, err
}
