package app

import (
	"context"
	"database/sql"
	"errors"

	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
)

func (a *App) RunInbox(ctx context.Context) {
	inboxdelivery.Run(ctx, a.db, "tasks", a.taskAlerts)
}

func (a *App) taskAlerts(ctx context.Context, event inboxdelivery.Event) ([]*pb.PublishRequest, error) {
	var target, kind, recipient string
	err := a.db.QueryRowContext(ctx, `SELECT t.uuid,e.kind,
 CASE WHEN e.kind IN ('assigned','reassigned') THEN t.assignee_uuid::text ELSE t.author_id END
 FROM task_events e JOIN tasks t ON e.task_id=t.id
 WHERE e.id=$1 AND NOT t.confidential AND NOT e.internal AND
 CASE WHEN e.kind IN ('assigned','reassigned') THEN t.assignee_uuid::text=e.data->>'assignee_uuid'
  AND EXISTS (SELECT 1 FROM effective_direction_access a WHERE a.direction_id=t.direction_id
              AND a.user_uuid=t.assignee_uuid AND a.role='executor' AND task_stage_allows(t.id,a.user_uuid))
  AND t.completed_at IS NULL AND NOT EXISTS (SELECT 1 FROM task_events n WHERE n.task_id=e.task_id AND n.id>e.id AND n.kind IN ('assigned','reassigned','unassigned'))
 WHEN e.kind='clarification_requested' THEN EXISTS (SELECT 1 FROM task_clarifications c WHERE c.task_id=t.id AND c.answered_at IS NULL AND c.requested_at=e.created_at)
 ELSE t.result_submitted_at=e.created_at END`, event.Target).Scan(&target, &kind, &recipient)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	msg := &pb.PublishRequest{RecipientUuid: recipient, TargetId: target}
	switch kind {
	case "assigned", "reassigned":
		msg.Kind = pb.InboxKind_INBOX_KIND_TASK_ASSIGNED
	case "clarification_requested":
		msg.Kind = pb.InboxKind_INBOX_KIND_TASK_CLARIFICATION
	case "result_submitted", "completed":
		msg.Kind = pb.InboxKind_INBOX_KIND_TASK_RESULT
	default:
		return nil, nil
	}
	return []*pb.PublishRequest{msg}, nil
}
