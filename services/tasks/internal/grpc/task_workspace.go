package grpc

import (
	"context"
	"dvgmu/tasks/internal/access"
	"errors"
	"slices"
	"strconv"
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
	registry := in.Workspace == api.TaskWorkspace_TASK_WORKSPACE_REGISTRY
	if !archive && !registry && in.Workspace != api.TaskWorkspace_TASK_WORKSPACE_DISPATCH {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid workspace"))
	}
	rights, err := c.taskAccess(ctx, actor)
	if err != nil {
		return nil, err
	}
	if (archive && !rights.CanExecute && !rights.CanViewQueues) || (!archive && !registry && !rights.CanDispatch) ||
		(registry && !rights.CanViewRegistry) || (in.ExportRows && (!registry || !rights.CanExportRegistry)) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("workspace access required"))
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
	filter := storage.WorkspaceFilter{Registry: registry, Export: in.ExportRows, State: in.State, Archive: archive, Participation: in.Participation, TaskListFilter: base, Queue: in.QueueCode, DueBefore: due, Overdue: in.OverdueOnly, Offset: int(in.Offset)}
	if registry {
		filter.ApplicantDepartmentID, err = applicantDepartmentID(in.ApplicantDepartment)
		if err != nil {
			return nil, err
		}
		name := strings.ToLower(strings.TrimSpace(in.Assignee))
		if in.AssigneeDepartment != nil || name != "" {
			filter.MatchAssignees = func(ids []string) ([]string, error) {
				profiles, err := c.applicant.LookupDirectoryEntries(ctx, ids)
				if err != nil {
					return nil, connect.NewError(connect.CodeUnavailable, errors.New("employee directory unavailable"))
				}
				var users []string
				for _, id := range ids {
					profile := profiles[id]
					codes := profileDepartmentCodes(profile)
					if dep := in.AssigneeDepartment; dep != nil && !slices.Contains(codes, *dep) && !(*dep == 0 && len(codes) == 0) {
						continue
					}
					if strings.Contains(strings.ToLower(workspaceName(profile)), name) {
						users = append(users, id)
					}
				}
				return users, nil
			}
		}
	}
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
	out := &api.ListTaskWorkspaceResponse{Completed: page.Completed, InProgress: page.InProgress, Unassigned: page.Unassigned, Total: page.Total, Overdue: page.Overdue, HighestPriority: page.HighestPriority}
	var ids []string
	for _, row := range page.Rows {
		if registry && row.AssigneeUUID != nil {
			ids = append(ids, *row.AssigneeUUID)
		}
		if row.Applicant != "" {
			ids = append(ids, row.Applicant)
		}
	}
	profiles, _ := c.applicant.LookupDirectoryEntries(ctx, ids)
	now := time.Now()
	for _, item := range page.Rows {
		if archive && item.UUID == "" {
			out.Rows = append(out.Rows, &api.TaskWorkspaceRow{MyAction: item.MyAction, ActedAt: timestamppb.New(item.ActedAt)})
			continue
		}
		msg := &api.QueueTaskListItem{Uuid: item.UUID, Number: item.Number, Title: item.Title, CreatedAt: timestamppb.New(item.CreatedAt), AssignmentOnly: !archive && item.Confidential, ServiceName: item.ServiceName, PriorityName: item.PriorityName, StatusName: item.StatusName, StatusColor: item.StatusColor}
		if !msg.AssignmentOnly {
			msg.Sla = taskSLA(item.CertificateReadyAt, item.SLADueAt, item.ResultSubmittedAt, item.CompletedAt, item.FirstResponseAt, item.CreatedAt, now)
		}
		var completed, acted *timestamppb.Timestamp
		var departments []int32
		if registry {
			msg.ServiceId = item.ServiceID
			if item.CompletedAt != nil {
				completed = timestamppb.New(*item.CompletedAt)
			}
			if item.AssigneeUUID != nil {
				profile := profiles[*item.AssigneeUUID]
				msg.AssigneeUuid = item.AssigneeUUID
				msg.AssigneeFullName = workspaceName(profile)
				departments = profileDepartmentCodes(profile)
			}
		}
		if archive {
			acted = timestamppb.New(item.ActedAt)
		}
		out.Rows = append(out.Rows, &api.TaskWorkspaceRow{Stage: item.Stage, CompletedAt: completed, ApplicantDepartment: workspaceDepartment(item.ApplicantDepartment), AssigneeDepartments: departments, MyAction: item.MyAction, ActedAt: acted, AssignedToMe: item.AssignedToMe, ResultExcerpt: item.ResultExcerpt, Task: msg, QueueCode: item.QueueCode, QueueName: item.QueueName, Applicant: workspaceName(profiles[item.Applicant]), Version: item.Version})
	}
	return connect.NewResponse(out), nil
}

func workspaceName(profile *access.DirectoryProfile) string {
	if profile == nil {
		return ""
	}
	return profile.FullName
}

func workspaceDepartment(value string) int32 {
	id, err := strconv.ParseInt(value, 10, 32)
	if err != nil || id < 1 {
		return 0
	}
	return int32(id)
}
