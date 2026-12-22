package center

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"

	"dvgmu/notification/internal/utils"
)

func emailPreview(important, requireAck bool) (string, string) {
	if requireAck {
		return "ДВГМУ · Требуется ознакомление", "В личном кабинете доступно важное объявление. Откройте его и подтвердите ознакомление на портале."
	}
	if important {
		return "ДВГМУ · Важное уведомление", "В личном кабинете появилось важное сообщение. Откройте его на портале."
	}
	return "ДВГМУ · Новое уведомление", "В личном кабинете появилось новое сообщение. Откройте его на портале."
}

type emailJob struct {
	ID            int64
	RecipientUUID string
	Category      string
	Important     bool
	RequireAck    bool
	EmailAttempts int
	EmailRetryAt  time.Time
	Expired       bool
}

// Reserve briefly so no transaction or connection is held during SMTP.
func (c *Center) processEmail(ctx context.Context) (bool, error) {
	db := c.db.WithContext(ctx)
	var job emailJob
	claim := db.Raw(`WITH due AS (
 SELECT id FROM notifications WHERE email_status='pending' AND email_retry_at<=now()
 ORDER BY email_retry_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE notifications n SET email_retry_at=now()+interval '2 minutes',email_attempts=email_attempts+1
 FROM due WHERE n.id=due.id
 RETURNING n.id,n.recipient_uuid,n.category,n.important,n.require_ack,n.email_attempts,n.email_retry_at,
 n.resolved_at IS NOT NULL OR (n.expires_at IS NOT NULL AND n.expires_at<=now()) AS expired`).Scan(&job)
	if claim.Error != nil || claim.RowsAffected == 0 {
		return false, claim.Error
	}
	status, reason := "skipped", "expired"
	if !job.Expired {
		status, reason = c.deliverEmail(ctx, job)
	}
	// Once DATA is accepted, keep the receipt even if shutdown or cancellation
	// arrived while SMTP was processing the message.
	if status == "sent" {
		receiptCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		result := c.db.WithContext(receiptCtx).Exec("UPDATE notifications SET email_status='sent',email_error='' WHERE id=? AND email_retry_at=? AND email_status IN ('pending','skipped')", job.ID, job.EmailRetryAt)
		return true, result.Error
	}
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	if status == "pending" && job.EmailAttempts >= 6 {
		status = "failed"
	}
	if status == "failed" {
		c.log.Error("email delivery stopped", "notice", job.ID, "reason", reason)
	}
	next := gorm.Expr("now() + make_interval(secs => ?)", 30<<min(job.EmailAttempts-1, 5))
	result := db.Table("notifications").Where("id=? AND email_status='pending' AND email_retry_at=?", job.ID, job.EmailRetryAt).
		Updates(map[string]any{"email_status": status, "email_error": reason, "email_retry_at": next})
	return true, result.Error
}

func (c *Center) deliverEmail(ctx context.Context, job emailJob) (status, reason string) {
	enabled, err := c.emailEnabled(ctx, job.RecipientUUID, job.Category)
	if err != nil {
		return "pending", "preferences"
	}
	if !enabled {
		return "skipped", "unsubscribed"
	}
	address, err := c.email(ctx, job.RecipientUUID)
	if err != nil {
		return "pending", "directory"
	}
	if address == "" {
		return "skipped", "no_address"
	}
	var pending bool
	err = c.db.WithContext(ctx).Raw(`SELECT EXISTS(SELECT 1 FROM notifications WHERE id=? AND email_status='pending' AND email_retry_at=?
 AND resolved_at IS NULL AND (expires_at IS NULL OR expires_at>now()))`, job.ID, job.EmailRetryAt).Scan(&pending).Error
	if err != nil {
		return "pending", "check"
	}
	if !pending {
		return "skipped", "cancelled"
	}
	subject, body := emailPreview(job.Important, job.RequireAck)
	body += fmt.Sprintf("\r\n\r\n%s/lk/notifications?id=%d", strings.TrimRight(c.portalURL, "/"), job.ID)
	err = c.sender.Send(ctx, utils.Message{Channel: utils.ChannelEmail, Recipient: address, Subject: subject, Body: body})
	switch {
	case err == nil:
		return "sent", ""
	case errors.Is(err, utils.ErrInvalidRecipient):
		return "skipped", "invalid_address"
	case errors.Is(err, utils.ErrChannelNotConfigured):
		return "pending", "smtp_not_configured"
	default:
		return "pending", "smtp"
	}
}

func (c *Center) Run(ctx context.Context) {
	var workers sync.WaitGroup
	work := func(name string, process func(context.Context) (bool, error)) {
		for ctx.Err() == nil {
			more, err := process(ctx)
			if ctx.Err() != nil {
				return
			}
			if err != nil {
				c.log.Error("notification worker failed", "queue", name)
			}
			if more && err == nil {
				continue
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(2 * time.Second):
			}
		}
	}
	workers.Go(func() { work("campaign", c.processCampaign) })
	workers.Go(func() { work("email", c.processEmail) })
	workers.Go(func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				var counts struct{ Due, Pending, Failed int64 }
				err := c.db.WithContext(ctx).Raw(`SELECT
    (SELECT count(*) FROM campaigns WHERE retry_at<=now() AND status IN ('scheduled','sending')) AS due,
    count(*) FILTER (WHERE email_status='pending') AS pending,
    count(*) FILTER (WHERE email_status='failed') AS failed
    FROM notifications WHERE email_status IN ('pending','failed')`).Scan(&counts).Error
				if err != nil {
					c.log.Warn("notification queue metrics unavailable")
					continue
				}
				c.log.Info("notification queues", "campaigns_due", counts.Due, "emails_pending", counts.Pending, "emails_failed", counts.Failed)
			}
		}
	})
	workers.Wait()
}
