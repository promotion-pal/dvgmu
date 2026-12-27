package app

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"
	"time"

	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// Opt in only after a warning interval has been agreed. Schedule from new events,
// never by scanning and notifying the whole backlog at startup.
func warningInterval() time.Duration {
	d, err := time.ParseDuration(os.Getenv("INBOX_SLA_WARNING"))
	if err != nil || d < time.Second {
		return 0
	}
	return d
}

// A changed deadline or assignee invalidates both old entries. The key stays
// stable across repeated answers and worker retries for the same assignment.
const deadlineKey = `'sla:'||t.id||':'||t.assignee_uuid||':'||extract(epoch from t.sla_due_at)||':'`
const activeDeadline = `t.sla_due_at IS NOT NULL AND t.assignee_uuid IS NOT NULL
 AND NOT t.confidential AND t.completed_at IS NULL AND t.result_submitted_at IS NULL
 AND t.certificate_ready_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM certificate_services c WHERE c.service_id=t.service_id)
 AND NOT EXISTS (SELECT 1 FROM task_clarifications c WHERE c.task_id=t.id AND c.answered_at IS NULL)`

func (a *App) scheduleDeadlines(ctx context.Context, eventID string) error {
	warning := warningInterval()

	_, err := a.db.ExecContext(ctx, `INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
 SELECT `+deadlineKey+`||job.kind,t.id::text,job.at,job.at FROM tasks t
 JOIN task_events e ON e.task_id=t.id
 LEFT JOIN services s ON s.id=t.service_id
 CROSS JOIN LATERAL (SELECT CASE WHEN COALESCE(s.warning_hours,-1)=-1 THEN $2::double precision ELSE s.warning_hours*3600 END AS seconds,
 CASE WHEN COALESCE(s.warning_hours,-1)=-1 THEN $2::double precision>0 ELSE s.notify_overdue END AS overdue) prefs
 CROSS JOIN LATERAL (VALUES ('due',greatest(e.created_at,t.sla_due_at-make_interval(secs=>prefs.seconds))),('overdue',greatest(e.created_at,t.sla_due_at))) job(kind,at)
 WHERE e.id=$1 AND `+activeDeadline+`
 AND ((job.kind='overdue' AND prefs.overdue) OR (job.kind='due' AND prefs.seconds>0 AND t.sla_due_at>now()))
 ON CONFLICT DO NOTHING`, eventID, warning.Seconds())
	return err
}

func (a *App) deadlineAlerts(ctx context.Context, e inboxdelivery.Event) ([]*pb.PublishRequest, error) {

	var due time.Time
	m := &pb.PublishRequest{Kind: pb.InboxKind_INBOX_KIND_TASK_OVERDUE}
	err := a.db.QueryRowContext(ctx, `SELECT t.uuid,t.number,t.assignee_uuid,t.sla_due_at FROM tasks t LEFT JOIN services s ON s.id=t.service_id
 WHERE (CASE WHEN COALESCE(s.warning_hours,-1)=-1 THEN $3::double precision>0
 WHEN t.sla_due_at>now() THEN s.warning_hours>0 AND t.sla_due_at<=now()+make_interval(hours=>s.warning_hours)
 ELSE s.notify_overdue END)
 AND t.id=$1 AND `+activeDeadline+`
 AND EXISTS (SELECT 1 FROM effective_direction_access a WHERE a.direction_id=COALESCE(t.stage_direction_id,t.direction_id)
 AND a.user_uuid=t.assignee_uuid AND a.role='executor' AND task_stage_allows(t.id,a.user_uuid))
 AND $2=`+deadlineKey+`||CASE WHEN t.sla_due_at>now() THEN 'due' ELSE 'overdue' END`, e.Target, e.Key, warningInterval().Seconds()).Scan(&m.TargetId, &m.TaskNumber, &m.RecipientUuid, &due)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if strings.HasSuffix(e.Key, ":due") {
		m.Kind = pb.InboxKind_INBOX_KIND_TASK_DUE
		m.ArchiveAt = timestamppb.New(due)
	}
	return []*pb.PublishRequest{m}, nil
}
