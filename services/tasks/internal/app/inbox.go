package app

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"google.golang.org/protobuf/types/known/timestamppb"

	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
)

func (a *App) RunInbox(ctx context.Context) {
	inboxdelivery.Run(ctx, a.db, "tasks", a.taskAlerts)
}

func (a *App) taskAlerts(ctx context.Context, event inboxdelivery.Event) ([]*pb.PublishRequest, error) {
	if strings.HasPrefix(event.Key, "sla:") {
		return a.deadlineAlerts(ctx, event)
	}
	var target, number, kind, author, executor, reviewer string
	var due sql.NullTime
	err := a.db.QueryRowContext(ctx, `SELECT t.uuid,t.number,e.kind,t.author_id,coalesce(t.assignee_uuid::text,''),
 coalesce(r.reviewer_uuid::text,''),coalesce(r.due_at,t.dispute_due_at)
 FROM task_events e JOIN tasks t ON e.task_id=t.id
 LEFT JOIN task_result_reviews r ON r.task_id=t.id
 WHERE e.id=$1 AND NOT t.confidential AND NOT e.internal
 AND NOT EXISTS (SELECT 1 FROM certificate_services c WHERE c.service_id=t.service_id)
 AND CASE
 WHEN e.kind IN ('assigned','reassigned','clarification_answered','result_disputed','result_returned') THEN
  (e.kind NOT IN ('assigned','reassigned') OR t.assignee_uuid::text=e.data->>'assignee_uuid')
  AND EXISTS (SELECT 1 FROM effective_direction_access a WHERE a.direction_id=COALESCE(t.stage_direction_id,t.direction_id)
              AND a.user_uuid=t.assignee_uuid AND a.role='executor' AND task_stage_allows(t.id,a.user_uuid))
  AND t.completed_at IS NULL AND NOT EXISTS (SELECT 1 FROM task_events n WHERE n.task_id=e.task_id AND n.id>e.id AND n.kind IN ('assigned','reassigned','unassigned'))
  AND (e.kind IN ('assigned','reassigned') OR (t.result_submitted_at IS NULL AND NOT EXISTS
    (SELECT 1 FROM task_events n WHERE n.task_id=e.task_id AND n.id>e.id AND n.kind IN ('clarification_requested','completed','result_submitted'))))
 WHEN e.kind='clarification_requested' THEN EXISTS (SELECT 1 FROM task_clarifications c WHERE c.task_id=t.id AND c.answered_at IS NULL AND c.requested_at=e.created_at)
 WHEN e.kind IN ('registered','deadline_changed') THEN true
 WHEN e.kind='result_auto_closed' THEN t.completed_at=e.created_at
 WHEN e.kind='result_submitted' THEN t.result_submitted_at=e.created_at AND t.completed_at IS NULL
 ELSE t.result_submitted_at=e.created_at END`, event.Target).Scan(&target, &number, &kind, &author, &executor, &reviewer, &due)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	switch kind {
	case "assigned", "reassigned", "deadline_changed", "result_returned", "result_disputed", "clarification_answered":
		if err := a.scheduleDeadlines(ctx, event.Target); err != nil {
			return nil, err
		}
	}
	msg := func(user string, k pb.InboxKind) *pb.PublishRequest {
		return &pb.PublishRequest{RecipientUuid: user, TargetId: target, TaskNumber: number, Kind: k}
	}
	var alerts []*pb.PublishRequest
	switch kind {
	case "registered":
		alerts = append(alerts, msg(author, pb.InboxKind_INBOX_KIND_TASK_REGISTERED))
	case "assigned", "reassigned":
		alerts = append(alerts, msg(executor, pb.InboxKind_INBOX_KIND_TASK_ASSIGNED))
		if author != executor {
			alerts = append(alerts, msg(author, pb.InboxKind_INBOX_KIND_TASK_DELEGATED))
		}
	case "clarification_requested":
		alerts = append(alerts, msg(author, pb.InboxKind_INBOX_KIND_TASK_CLARIFICATION))
	case "clarification_answered":
		alerts = append(alerts, msg(executor, pb.InboxKind_INBOX_KIND_TASK_ANSWERED))
	case "result_disputed":
		alerts = append(alerts, msg(executor, pb.InboxKind_INBOX_KIND_TASK_DISPUTED))
	case "result_returned":
		alerts = append(alerts, msg(executor, pb.InboxKind_INBOX_KIND_TASK_RETURNED))
	case "result_auto_closed":
		alerts = append(alerts, msg(author, pb.InboxKind_INBOX_KIND_TASK_AUTO_CLOSED))
	case "result_submitted", "completed":
		result := msg(author, pb.InboxKind_INBOX_KIND_TASK_RESULT)
		alerts = append(alerts, result)
		if due.Valid {
			result.ReviewDue = timestamppb.New(due.Time)
			if reviewer != "" && reviewer != author {
				review := msg(reviewer, pb.InboxKind_INBOX_KIND_TASK_REVIEW)
				review.ReviewDue = timestamppb.New(due.Time)
				alerts = append(alerts, review)
			}
		}
	}
	return alerts, nil
}
