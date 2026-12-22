package center

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

var (
	eventKeyPattern = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$")
	categoryPattern = regexp.MustCompile("^[a-z][a-z0-9._-]{0,63}$")
)

func inboxInvalid(msg string) error {
	return connect.NewError(connect.CodeInvalidArgument, errors.New(msg))
}

func validActionPath(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 1024 || u.IsAbs() || u.Host != "" ||
		!strings.HasPrefix(raw, "/") || strings.ContainsAny(raw, " \t\r\n\\") ||
		strings.Contains(u.Path, "//") || strings.ContainsAny(u.Path, "\\%") ||
		strings.IndexFunc(u.Path, unicode.IsControl) != -1 {
		return false
	}
	for _, part := range strings.Split(u.Path, "/") {
		if part == "." || part == ".." {
			return false
		}
	}
	return u.Path == "/cabinet" || u.Path == "/lk" || strings.HasPrefix(u.Path, "/lk/")
}

func validateContent(v *pb.Content) error {
	if !categoryPattern.MatchString(v.GetCategory()) {
		return inboxInvalid("некорректная категория уведомления")
	}
	if strings.TrimSpace(v.Title) == "" || utf8.RuneCountInString(v.Title) > 160 || strings.IndexFunc(v.Title, unicode.IsControl) != -1 {
		return inboxInvalid("укажите заголовок длиной до 160 символов")
	}
	if strings.TrimSpace(v.Body) == "" || utf8.RuneCountInString(v.Body) > 8000 || strings.ContainsRune(v.Body, 0) {
		return inboxInvalid("укажите текст длиной до 8000 символов")
	}
	if v.RequireAck && !v.Important {
		return inboxInvalid("подтверждение доступно только для важных сообщений")
	}
	if v.ActionLabel != "" || v.ActionPath != "" {
		if strings.TrimSpace(v.ActionLabel) == "" || utf8.RuneCountInString(v.ActionLabel) > 64 ||
			strings.IndexFunc(v.ActionLabel, unicode.IsControl) != -1 || !validActionPath(v.ActionPath) {
			return inboxInvalid("укажите название действия до 64 символов и путь внутри личного кабинета")
		}
	}
	const lastSecond = 253402300799 // 9999-12-31 UTC
	if v.DueAt < 0 || v.ExpiresAt < 0 || v.DueAt > lastSecond || v.ExpiresAt > lastSecond ||
		(v.ExpiresAt != 0 && v.DueAt > v.ExpiresAt) {
		return inboxInvalid("проверьте срок действия и срок исполнения")
	}
	return nil
}

func (c *Center) Publish(ctx context.Context, req *connect.Request[pb.Event]) (*connect.Response[pb.DeliveryStatus], error) {
	out, err := c.publishEvents(ctx, []*pb.Event{req.Msg})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(out.Results[0]), nil
}

func (c *Center) PublishBatch(ctx context.Context, req *connect.Request[pb.Events]) (*connect.Response[pb.DeliveryStatuses], error) {
	out, err := c.publishEvents(ctx, req.Msg.Events)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(out), nil
}

func (c *Center) publishEvents(ctx context.Context, events []*pb.Event) (*pb.DeliveryStatuses, error) {
	source := sourceFrom(ctx)
	if len(events) == 0 || len(events) > 100 {
		return nil, inboxInvalid("передайте от 1 до 100 событий")
	}
	order := make([]int, len(events))
	var recipients []string
	for i, event := range events {
		order[i] = i
		if !eventKeyPattern.MatchString(event.GetEventId()) {
			return nil, inboxInvalid("некорректный идентификатор события")
		}
		if err := validateContent(event.Content); err != nil {
			return nil, err
		}
		if source.Name == "" || !source.Allows(event.Content.Category) {
			return nil, connect.NewError(connect.CodePermissionDenied, errors.New("категория недоступна источнику"))
		}
		if len(event.Recipients) == 0 || len(event.Recipients) > 200 || len(recipients)+len(event.Recipients) > 1000 {
			return nil, inboxInvalid("нужно от 1 до 200 адресатов на событие и до 1000 на пакет")
		}
		for _, uuid := range event.Recipients {
			recipients = append(recipients, strings.ToLower(uuid))
		}
	}
	if _, err := c.activeRecipients(ctx, recipients); err != nil {
		return nil, err
	}

	// Acquire event locks in a stable order even when two batches overlap.
	slices.SortFunc(order, func(a, b int) int { return strings.Compare(events[a].EventId, events[b].EventId) })
	out := &pb.DeliveryStatuses{Results: make([]*pb.DeliveryStatus, len(events))}
	err := c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockInboxes(tx, recipients); err != nil {
			return err
		}
		for _, i := range order {
			status, err := publishLocked(tx, source.Name, events[i])
			if err != nil {
				return err
			}
			out.Results[i] = status
		}
		return nil
	})
	return out, err
}

func lockEvent(tx *gorm.DB, source, id string) error {
	return tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", source+":"+id).Error
}

// Sequence IDs must become visible in order within an inbox for MarkAllRead.
// Lock the entire batch in sorted order before assigning IDs. Bounded buckets
// keep concurrent fan-out within PostgreSQL's shared advisory lock budget.
func lockInboxes(tx *gorm.DB, recipients []string) error {
	raw, err := json.Marshal(recipients)
	if err != nil {
		return err
	}
	return tx.Exec(`SELECT pg_advisory_xact_lock(2, bucket)
		FROM (SELECT DISTINCT hashtext(lower(value)) & 4095 AS bucket
		      FROM jsonb_array_elements_text(?::jsonb) ORDER BY bucket) AS inboxes`, string(raw)).Error
}

// The campaign worker can fan out an immutable event in multiple transactions.
func publish(tx *gorm.DB, source string, event *pb.Event) (*pb.DeliveryStatus, error) {
	if err := lockInboxes(tx, event.Recipients); err != nil {
		return nil, err
	}
	return publishLocked(tx, source, event)
}

func publishLocked(tx *gorm.DB, source string, event *pb.Event) (*pb.DeliveryStatus, error) {
	if err := lockEvent(tx, source, event.EventId); err != nil {
		return nil, err
	}
	var first inboxRow
	saved := tx.Table("notifications").Where("source = ? AND event_id = ?", source, event.EventId).Limit(1).Scan(&first)
	if saved.Error != nil {
		return nil, saved.Error
	}
	v := event.Content
	if saved.RowsAffected != 0 {
		if !proto.Equal(first.content(), v) {
			return nil, connect.NewError(connect.CodeAlreadyExists, errors.New("событие с таким идентификатором уже имеет другое содержание"))
		}
		if first.ResolvedAt != nil || (v.ExpiresAt != 0 && v.ExpiresAt <= time.Now().Unix()) {
			return deliveryStatus(tx, source, event.EventId)
		}
	} else if v.ExpiresAt != 0 && v.ExpiresAt <= time.Now().Unix() {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("срок действия уведомления истёк"))
	}
	recipients, err := json.Marshal(event.Recipients)
	if err != nil {
		return nil, err
	}
	err = tx.Exec(`INSERT INTO notifications (
		recipient_uuid, source, event_id, category, title, body, important, require_ack,
		action_label, action_path, expires_at, due_at, email_status)
		SELECT r.uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, to_timestamp(NULLIF(?::bigint,0)), to_timestamp(NULLIF(?::bigint,0)),
			CASE WHEN p.email_enabled THEN 'pending' ELSE 'skipped' END
		FROM (SELECT DISTINCT lower(value) AS uuid FROM jsonb_array_elements_text(?::jsonb)) r
		LEFT JOIN notification_preferences p ON p.recipient_uuid=r.uuid AND p.category=?
		ON CONFLICT (source,event_id,recipient_uuid) DO NOTHING`,
		source, event.EventId, v.Category, v.Title, v.Body, v.Important, v.RequireAck, v.ActionLabel, v.ActionPath,
		v.ExpiresAt, v.DueAt, string(recipients), v.Category).Error
	if err != nil {
		return nil, err
	}
	return deliveryStatus(tx, source, event.EventId)
}

func deliveryStatus(tx *gorm.DB, source, id string) (*pb.DeliveryStatus, error) {
	out := &pb.DeliveryStatus{EventId: id}
	err := tx.Raw(`SELECT count(*) AS published,
		count(*) FILTER (WHERE email_status='pending') AS email_pending,
		count(*) FILTER (WHERE email_status='sent') AS email_sent,
		count(*) FILTER (WHERE email_status='skipped') AS email_skipped,
		count(*) FILTER (WHERE email_status='failed') AS email_failed
		FROM notifications WHERE source=? AND event_id=?`, source, id).
		Row().Scan(&out.Published, &out.EmailPending, &out.EmailSent, &out.EmailSkipped, &out.EmailFailed)
	return out, err
}

func (c *Center) Resolve(ctx context.Context, req *connect.Request[pb.EventKey]) (*connect.Response[pb.DeliveryStatus], error) {
	return c.publisherStatus(ctx, req.Msg.EventId, true)
}

func (c *Center) GetDeliveryStatus(ctx context.Context, req *connect.Request[pb.EventKey]) (*connect.Response[pb.DeliveryStatus], error) {
	return c.publisherStatus(ctx, req.Msg.EventId, false)
}

func (c *Center) publisherStatus(ctx context.Context, id string, resolve bool) (*connect.Response[pb.DeliveryStatus], error) {
	if !eventKeyPattern.MatchString(id) {
		return nil, inboxInvalid("некорректный идентификатор события")
	}
	source := sourceFrom(ctx)
	var status *pb.DeliveryStatus
	err := c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if resolve {
			if err := lockEvent(tx, source.Name, id); err != nil {
				return err
			}
		}
		var category string
		result := tx.Table("notifications").Select("category").Where("source=? AND event_id=?", source.Name, id).Limit(1).Scan(&category)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 || !source.Allows(category) {
			return connect.NewError(connect.CodeNotFound, errors.New("событие не найдено"))
		}
		if resolve {
			err := tx.Exec(`UPDATE notifications SET resolved_at=now(),
				email_status=CASE WHEN email_status='pending' THEN 'skipped' ELSE email_status END
				WHERE source=? AND event_id=? AND resolved_at IS NULL`, source.Name, id).Error
			if err != nil {
				return err
			}
		}
		var err error
		status, err = deliveryStatus(tx, source.Name, id)
		return err
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(status), nil
}
