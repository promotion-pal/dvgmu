package center

import (
	"context"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	pb "fesmu/contract/notification/service"
)

const campaignBatchSize = 200

func campaignEventID(id int64) string {
	return fmt.Sprintf("campaign:%d", id)
}

func (c *Center) processCampaign(ctx context.Context) (bool, error) {
	db := c.db.WithContext(ctx)
	var task campaignRow
	// Lease one batch without holding a database transaction during directory lookups.
	claim := db.Raw(`WITH due AS (
    SELECT id FROM campaigns WHERE status IN ('scheduled','sending') AND retry_at<=now()
    ORDER BY retry_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
    UPDATE campaigns c SET status='sending', retry_at=now()+interval '1 minute', updated_at=now()
    FROM due WHERE c.id=due.id RETURNING c.*`).Scan(&task)
	if claim.Error != nil || claim.RowsAffected == 0 {
		return false, claim.Error
	}
	err := c.deliverCampaignBatch(ctx, db, &task)
	if err != nil {
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		permanent := false
		message := "Ошибка отправки, повторим позже"
		switch connect.CodeOf(err) {
		case connect.CodePermissionDenied, connect.CodeUnauthenticated:
			permanent, message = true, "У отправителя больше нет права на эту рассылку"
		case connect.CodeInvalidArgument, connect.CodeFailedPrecondition:
			permanent, message = true, "Объявление устарело или недоступно для отправки"
		}
		if permanent || task.Attempts >= 7 {
			if !permanent {
				message = "Не удалось выполнить рассылку после нескольких попыток"
			}
			if c.log != nil {
				c.log.Error("campaign delivery stopped", "campaign", task.ID, "code", connect.CodeOf(err))
			}
			err = db.Transaction(func(tx *gorm.DB) error {
				res := campaignLease(tx, &task).Updates(map[string]any{
					"status": "failed", "finished_at": time.Now(), "last_error": message, "retry_at": nil,
				})
				if res.Error != nil || res.RowsAffected == 0 {
					return res.Error
				}
				return stopCampaignEmail(tx, task.ID, "campaign_failed").Error
			})
		} else {
			err = campaignLease(db, &task).Updates(map[string]any{
				"attempts": task.Attempts + 1, "last_error": message, "retry_at": gorm.Expr("now() + make_interval(secs => ?)", 5<<task.Attempts),
			}).Error
		}
	}
	return err == nil, err
}

func campaignLease(db *gorm.DB, task *campaignRow) *gorm.DB {
	return db.Table("campaigns").Where("id=? AND status='sending' AND retry_at=?", task.ID, task.RetryAt)
}

func (c *Center) deliverCampaignBatch(ctx context.Context, db *gorm.DB, task *campaignRow) error {
	msg, err := task.decode()
	if err != nil {
		return err
	}
	if err := validateSchedule(msg.Content, time.Now().Unix()); err != nil {
		return err
	}
	access, err := c.campaignAccess(ctx, task.AuthorUUID)
	if err != nil {
		return err
	}
	var batch []string
	if err = db.Table("campaign_recipients").Where("campaign_id=?", task.ID).Order("recipient_uuid").Offset(int(task.Processed)).Limit(campaignBatchSize).Pluck("recipient_uuid", &batch).Error; err != nil {
		return err
	}
	if len(batch) == 0 {
		return fmt.Errorf("campaign %d has no recipients in snapshot", task.ID)
	}
	people, err := c.currentRecipients(ctx, access, msg.Audience, batch)
	if err != nil {
		return err
	}
	uuids := make([]string, 0, len(people))
	for _, person := range people {
		uuids = append(uuids, person.Uuid)
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var id int64
		res := campaignLease(tx, task).Select("id").Clauses(clause.Locking{Strength: "UPDATE"}).Scan(&id)
		if res.Error != nil || res.RowsAffected == 0 {
			return res.Error
		}
		// Directory lookup can outlive a grant. Hold the current grant through commit.
		if !access.Admin {
			var grant struct{ Scope []byte }
			res := tx.Raw("SELECT scope FROM notification_grants WHERE user_uuid=? FOR SHARE", task.AuthorUUID).Scan(&grant)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return audienceDenied()
			}
			var current pb.Access
			if err := proto.Unmarshal(grant.Scope, &current); err != nil {
				return err
			}
			if !proto.Equal(access, &current) {
				return campaignError(connect.CodeAborted, "Права изменились, требуется повторная проверка аудитории")
			}
		}
		if len(uuids) > 0 {
			event := &pb.Event{EventId: campaignEventID(task.ID), Recipients: uuids, Content: msg.Content}
			if _, err := publish(tx, "portal", event); err != nil {
				return err
			}
		}
		processed := task.Processed + int32(len(batch))
		updates := map[string]any{"processed": processed, "attempts": 0, "last_error": "", "retry_at": gorm.Expr("now()")}
		if processed >= task.Planned {
			updates["status"], updates["finished_at"], updates["retry_at"] = "sent", time.Now(), nil
		}
		return campaignLease(tx, task).Updates(updates).Error
	})
}

func stopCampaignEmail(tx *gorm.DB, id int64, reason string) *gorm.DB {
	return tx.Exec(`UPDATE notifications SET email_status='skipped', email_error=?
     WHERE source='portal' AND event_id=? AND email_status='pending'`, reason, campaignEventID(id))
}
