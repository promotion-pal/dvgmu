package grpc

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) ListTaskWorkspace(ctx context.Context, req *connect.Request[api.ListTaskWorkspaceRequest]) (*connect.Response[api.ListTaskWorkspaceResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	in := req.Msg
	archive := in.Workspace == api.TaskWorkspace_TASK_WORKSPACE_ARCHIVE
	if !archive && in.Workspace != api.TaskWorkspace_TASK_WORKSPACE_DISPATCH {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid workspace"))
	}
	rights, err := c.taskAccess(ctx, actor)
	if err != nil {
		return nil, err
	}
	if (archive && !rights.CanExecute && !rights.CanViewQueues) || (!archive && !rights.CanDispatch) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("assignment access required"))
	}
	base, err := readTaskListFilter(in.ServiceId, in.StatusId, in.PriorityId, in.CreatedFrom, in.CreatedBefore)
	if err != nil {
		return nil, err
	}
	base.DirectionID = in.DirectionId
	base.Search = strings.TrimSpace(in.Search)
	due, err := taskListTimestamp(in.DueBefore, "due_before")
	if err != nil {
		return nil, err
	}
	filter := storage.WorkspaceFilter{Archive: archive, Participation: in.Participation, TaskListFilter: base, Queue: in.QueueCode, DueBefore: due, Overdue: in.OverdueOnly, Offset: int(in.Offset)}
	match := func(ids []string) []string {
		var found []string
		for id, name := range c.applicant.LookupUserNames(ctx, ids) {
			if strings.Contains(strings.ToLower(name), strings.ToLower(base.Search)) {
				found = append(found, id)
			}
		}
		return found
	}
	page, err := c.service.Workspace(ctx, actor.ID, filter, in.PageSize, match)
	if err != nil {
		return nil, c.rpcError(err, "loading task workspace failed")
	}
	out := &api.ListTaskWorkspaceResponse{Total: page.Total, Overdue: page.Overdue, HighestPriority: page.HighestPriority}
	var ids []string
	for _, row := range page.Rows {
		if row.Applicant != "" {
			ids = append(ids, row.Applicant)
		}
	}
	names := c.applicant.LookupUserNames(ctx, ids)
	now := time.Now()
	for _, item := range page.Rows {
		msg := &api.QueueTaskListItem{Uuid: item.UUID, Number: item.Number, Title: item.Title, CreatedAt: timestamppb.New(item.CreatedAt), AssignmentOnly: !archive && item.Confidential, ServiceName: item.ServiceName, PriorityName: item.PriorityName, StatusName: item.StatusName, StatusColor: item.StatusColor}
		if !msg.AssignmentOnly {
			msg.Sla = taskSLA(item.CertificateReadyAt, item.SLADueAt, item.ResultSubmittedAt, item.CompletedAt, item.FirstResponseAt, item.CreatedAt, now)
		}
		var acted *timestamppb.Timestamp
		if archive {
			acted = timestamppb.New(item.ActedAt)
		}
		out.Rows = append(out.Rows, &api.TaskWorkspaceRow{MyAction: item.MyAction, ActedAt: acted, AssignedToMe: item.AssignedToMe, ResultExcerpt: item.ResultExcerpt, Task: msg, QueueCode: item.QueueCode, QueueName: item.QueueName, Applicant: names[item.Applicant], Version: item.Version})
	}
	return connect.NewResponse(out), nil
}
