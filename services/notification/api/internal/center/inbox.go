package center

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	"gorm.io/gorm"
)

type inboxRow struct {
	ID, OriginalID                                       int64
	Source, Category, Title, Body                        string
	Important, RequireAck                                bool
	ActionLabel, ActionPath                              string
	CreatedAt                                            time.Time
	ReadAt, AcknowledgedAt, ExpiresAt, DueAt, ResolvedAt *time.Time
}

func inboxUnix(t *time.Time) int64 {
	if t == nil {
		return 0
	}
	return t.Unix()
}

func (item *inboxRow) content() *pb.Content {
	return &pb.Content{
		Category: item.Category, Title: item.Title, Body: item.Body,
		Important: item.Important, RequireAck: item.RequireAck,
		ActionLabel: item.ActionLabel, ActionPath: item.ActionPath,
		ExpiresAt: inboxUnix(item.ExpiresAt), DueAt: inboxUnix(item.DueAt),
	}
}

func (item *inboxRow) inactive() bool {
	return item.ResolvedAt != nil || item.ExpiresAt != nil && !item.ExpiresAt.After(time.Now())
}

func (item *inboxRow) notice() *pb.Notice {
	content := item.content()
	if item.inactive() {
		content.ActionPath, content.ActionLabel = "", ""
	}
	return &pb.Notice{
		Id: item.ID, OriginalId: item.OriginalID, Source: item.Source, Content: content, CreatedAt: item.CreatedAt.Unix(),
		ReadAt: inboxUnix(item.ReadAt), AcknowledgedAt: inboxUnix(item.AcknowledgedAt), ResolvedAt: inboxUnix(item.ResolvedAt),
	}
}

const inboxProjection = `notifications.*,
    CASE WHEN notifications.source='portal' THEN (
        SELECT n.id FROM campaigns c JOIN notifications n
          ON n.source='portal' AND n.event_id='campaign:'||c.correction_of
         AND n.recipient_uuid=notifications.recipient_uuid
        WHERE c.id=substring(notifications.event_id from '^campaign:([0-9]+)$')::bigint
    ) END AS original_id`

const pendingAckFilter = "require_ack AND acknowledged_at IS NULL AND resolved_at IS NULL AND (expires_at IS NULL OR expires_at>now())"

const bellFilter = `(important OR require_ack OR NOT jsonb_exists(
    coalesce((SELECT muted_categories FROM notification_portal_preferences WHERE recipient_uuid=?), '[]'::jsonb),
    category))`

func inboxCounts(db *gorm.DB, user string) (*pb.Counts, error) {
	counts := &pb.Counts{}
	err := db.Raw(`SELECT count(*), count(*) FILTER (WHERE `+bellFilter+`),
        (SELECT count(*) FROM notifications WHERE recipient_uuid=? AND `+pendingAckFilter+`),
        (SELECT COALESCE(max(id),0) FROM notifications WHERE recipient_uuid=?)
        FROM notifications WHERE recipient_uuid=? AND read_at IS NULL`, user, user, user, user).
		Row().Scan(&counts.Unread, &counts.BellUnread, &counts.PendingAck, &counts.LatestId)
	return counts, err
}

func (c *Center) UnreadCount(ctx context.Context, _ *connect.Request[pb.Empty]) (*connect.Response[pb.Counts], error) {
	out, err := inboxCounts(c.db.WithContext(ctx), userID(ctx))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(out), nil
}

func (c *Center) List(ctx context.Context, req *connect.Request[pb.InboxQuery]) (*connect.Response[pb.InboxPage], error) {
	q, user := req.Msg, userID(ctx)
	if q.Limit < 0 || q.Limit > 100 || q.BeforeId < 0 ||
		q.Category != "" && !categoryPattern.MatchString(q.Category) ||
		q.Source != "" && !categoryPattern.MatchString(q.Source) {
		return nil, inboxInvalid("проверьте параметры списка уведомлений")
	}
	limit := int(q.Limit)
	if limit == 0 {
		limit = 25
	}
	page := &pb.InboxPage{}
	err := c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		query := tx.Table("notifications").Select(inboxProjection).Where("recipient_uuid = ?", user)
		if q.BeforeId > 0 {
			query = query.Where("id < ?", q.BeforeId)
		}
		if q.UnreadOnly {
			query = query.Where("read_at IS NULL")
		}
		if q.BellOnly {
			query = query.Where(bellFilter, user)
		}
		if q.PendingAckOnly {
			query = query.Where(pendingAckFilter)
		}
		if q.Category != "" {
			query = query.Where("category=?", q.Category)
		}
		if q.Source != "" {
			query = query.Where("source=?", q.Source)
		}
		var rows []inboxRow
		if err := query.Order("id DESC").Limit(limit + 1).Scan(&rows).Error; err != nil {
			return err
		}
		if len(rows) > limit {
			rows = rows[:limit]
			page.NextBeforeId = rows[limit-1].ID
		}
		for i := range rows {
			page.Items = append(page.Items, rows[i].notice())
		}
		var err error
		page.Counts, err = inboxCounts(tx, user)
		return err
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(page), nil
}

func inboxMissing() error {
	return connect.NewError(connect.CodeNotFound, errors.New("уведомление не найдено"))
}

func (c *Center) GetNotice(ctx context.Context, req *connect.Request[pb.NoticeKey]) (*connect.Response[pb.Notice], error) {
	db, user := c.db.WithContext(ctx), userID(ctx)
	var row inboxRow
	result := db.Table("notifications").Select(inboxProjection).Where("recipient_uuid=? AND id=?", user, req.Msg.Id).Scan(&row)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, inboxMissing()
	}
	return connect.NewResponse(row.notice()), nil
}

func (c *Center) SetRead(ctx context.Context, req *connect.Request[pb.ReadChange]) (*connect.Response[pb.Notice], error) {
	var row inboxRow
	result := c.db.WithContext(ctx).Raw(`UPDATE notifications
        SET read_at=CASE WHEN ? THEN coalesce(read_at,now()) ELSE NULL END
        WHERE recipient_uuid=? AND id=? RETURNING `+inboxProjection, req.Msg.Read, userID(ctx), req.Msg.Id).Scan(&row)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, inboxMissing()
	}
	return connect.NewResponse(row.notice()), nil
}

func (c *Center) MarkAllRead(ctx context.Context, req *connect.Request[pb.ReadThrough]) (*connect.Response[pb.Counts], error) {
	if req.Msg.ThroughId <= 0 {
		return nil, inboxInvalid("укажите границу прочтения")
	}
	user := userID(ctx)
	var out *pb.Counts
	err := c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		err := tx.Exec(`UPDATE notifications SET read_at=now()
            WHERE recipient_uuid=? AND read_at IS NULL AND id<=?`, user, req.Msg.ThroughId).Error
		if err != nil {
			return err
		}
		out, err = inboxCounts(tx, user)
		return err
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(out), nil
}

func (c *Center) Acknowledge(ctx context.Context, req *connect.Request[pb.NoticeKey]) (*connect.Response[pb.Notice], error) {
	var row inboxRow
	result := c.db.WithContext(ctx).Raw(`UPDATE notifications
        SET acknowledged_at=coalesce(acknowledged_at,now()),
            read_at=CASE WHEN acknowledged_at IS NULL THEN coalesce(read_at,now()) ELSE read_at END
        WHERE recipient_uuid=? AND id=? AND require_ack
          AND (acknowledged_at IS NOT NULL OR (resolved_at IS NULL AND (expires_at IS NULL OR expires_at>now())))
        RETURNING `+inboxProjection, userID(ctx), req.Msg.Id).Scan(&row)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("подтверждение ознакомления недоступно"))
	}
	return connect.NewResponse(row.notice()), nil
}
