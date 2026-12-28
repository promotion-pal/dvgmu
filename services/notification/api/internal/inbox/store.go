package inbox

import (
	"context"
	"database/sql"
	"embed"
	"time"

	pb "fesmu/contract/notification/service"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"google.golang.org/protobuf/types/known/timestamppb"
)

//go:embed migrations/*.sql
var migrations embed.FS

func Open(dsn string) (*sql.DB, error) {
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(12)
	goose.SetBaseFS(migrations)
	if err = goose.SetDialect("postgres"); err == nil {
		err = goose.Up(db, "migrations")
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func (s *Server) publish(ctx context.Context, source, body string, m *pb.PublishRequest) (int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	// Serialize allocation per account: no lower ID may become visible after
	// a higher boundary has been returned by InboxFetch.
	if _, err = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text,0))", m.RecipientUuid); err != nil {
		return 0, err
	}
	var archiveAt *time.Time
	if m.ArchiveAt != nil {
		at := m.ArchiveAt.AsTime()
		archiveAt = &at
	}
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO inbox(recipient,source,event_key,kind,body,target_id,occurred_at,period,archive_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(recipient,source,event_key) DO NOTHING RETURNING id`,
		m.RecipientUuid, source, m.EventKey, int32(m.Kind), body, m.TargetId, m.OccurredAt.AsTime(), m.Period, archiveAt).Scan(&id)
	if err == nil && (s.email != nil || s.bot != nil) {
		_, err = tx.ExecContext(ctx, `INSERT INTO notification_deliveries(inbox_id,channel,verified_at)
 SELECT i.id,c.channel,c.verified_at FROM inbox i
 JOIN notification_preferences p USING(recipient,source)
 JOIN notification_channels c USING(recipient,channel)
 WHERE i.id=$1 AND c.paused_at IS NULL AND (i.archive_at IS NULL OR i.archive_at>now())
 AND ((c.channel='email' AND $2) OR (c.channel='max' AND $3))`, id, s.email != nil, s.bot != nil)
	} else if err == sql.ErrNoRows {
		err = tx.QueryRowContext(ctx, "SELECT id FROM inbox WHERE recipient=$1 AND source=$2 AND event_key=$3", m.RecipientUuid, source, m.EventKey).Scan(&id)
	}
	if err != nil {
		return 0, err
	}
	if source == "certificates" {
		// Refusal is terminal, even if a delayed reminder has a later due date.
		_, err = tx.ExecContext(ctx, `UPDATE notification_deliveries d SET status='cancelled',last_error=NULL
 FROM inbox i JOIN inbox refused USING(recipient,source,target_id)
 WHERE d.inbox_id=i.id AND d.status='pending'
 AND i.recipient=$1 AND i.source='certificates' AND i.target_id=$2
 AND i.kind IN ($3,$4) AND refused.kind=$5`, m.RecipientUuid, m.TargetId,
			pb.InboxKind_INBOX_KIND_CERTIFICATE_READY, pb.InboxKind_INBOX_KIND_CERTIFICATE_REMINDER, pb.InboxKind_INBOX_KIND_CERTIFICATE_REFUSED)
		if err != nil {
			return 0, err
		}
	}
	return id, tx.Commit()
}

// Evaluate expiry in PostgreSQL at the same snapshot as the unread count.
// This also handles events delivered after their deadline without a sweeper.
const active = "(archive_at IS NULL OR archive_at > now())"
const summarySQL = `SELECT COALESCE(max(id),0),count(*),
 (SELECT min(archive_at) FROM inbox WHERE recipient=$1 AND archive_at>now())
 FROM inbox WHERE recipient=$1 AND read_at IS NULL AND ` + active

func timestamp(t sql.NullTime) *timestamppb.Timestamp {
	if !t.Valid {
		return nil
	}
	return timestamppb.New(t.Time)
}

func (s *Server) page(ctx context.Context, user string, m *pb.InboxFetchRequest) (*pb.InboxPage, error) {
	limit := m.Limit
	if limit == 0 {
		limit = 25
	}
	tx, err := s.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	out := new(pb.InboxPage)
	var next sql.NullTime
	err = tx.QueryRowContext(ctx, summarySQL, user).Scan(&out.ThroughId, &out.Unread, &next)
	if err != nil {
		return nil, err
	}
	out.NextArchiveAt = timestamp(next)
	query := `SELECT id,kind,body,target_id,occurred_at,read_at,period,archive_at FROM inbox WHERE recipient=$1 AND ($2::bigint=0 OR id<$2)`
	if m.Archived {
		query += " AND archive_at <= now()"
	} else {
		query += " AND " + active
	}
	if m.UnreadOnly {
		query += " AND read_at IS NULL"
	}
	rows, err := tx.QueryContext(ctx, query+" ORDER BY id DESC LIMIT $3", user, m.BeforeId, limit+1)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(out.Items) == int(limit) {
			out.NextBeforeId = out.Items[limit-1].Id
			break
		}
		item := new(pb.InboxItem)
		var at time.Time
		var read, archive sql.NullTime
		var kind int32
		if err := rows.Scan(&item.Id, &kind, &item.Text, &item.TargetId, &at, &read, &item.Period, &archive); err != nil {
			return nil, err
		}
		item.Kind = pb.InboxKind(kind)
		item.OccurredAt = timestamppb.New(at)
		item.ReadAt = timestamp(read)
		item.ArchiveAt = timestamp(archive)
		out.Items = append(out.Items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	return out, tx.Commit()
}
