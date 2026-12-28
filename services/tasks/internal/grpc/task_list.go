package grpc

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) ListMyTasks(ctx context.Context, req *connect.Request[api.ListMyTasksRequest]) (*connect.Response[api.ListMyTasksResponse], error) {
	applicant, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	filter, err := readTaskListFilter(req.Msg.ServiceId, req.Msg.StatusId, req.Msg.PriorityId, req.Msg.CreatedFrom, req.Msg.CreatedBefore)
	if err != nil {
		return nil, err
	}
	var after *models.TaskListCursor
	if req.Msg.After != nil {
		after, err = readTaskListCursor(req.Msg.After.CreatedAt, req.Msg.After.Uuid)
		if err != nil {
			return nil, err
		}
	}

	filter.Completed, filter.LatestFirst, filter.Search = req.Msg.Completed, req.Msg.LatestFirst, strings.TrimSpace(req.Msg.Search)
	if len(filter.Search) > 1024 || strings.ContainsRune(filter.Search, 0) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid search"))
	}
	if filter.Completed != nil && after != nil {
		updated, err := taskListTimestamp(req.Msg.After.UpdatedAt, "after.updated_at")
		if err != nil || updated == nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("missing or invalid update time"))
		}
		after.ListUpdatedAt, after.Attention = *updated, req.Msg.After.Attention
	}
	tasks, next, err := c.service.ListMine(ctx, applicant.ID, filter, after, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err, "listing tasks failed")
	}
	response := &api.ListMyTasksResponse{Tasks: make([]*api.MyTaskListItem, 0, len(tasks))}
	now := time.Now()

	for _, item := range tasks {
		var updated *timestamppb.Timestamp
		var action api.ApplicantAction
		if filter.Completed != nil {
			updated = timestamppb.New(item.ListUpdatedAt)
			if item.Attention >= 2 {
				action = api.ApplicantAction(item.Attention)
			}
		}
		response.Tasks = append(response.Tasks, &api.MyTaskListItem{
			UpdatedAt: updated, Action: action, ResultExcerpt: item.ResultExcerpt,
			Uuid: item.UUID, Number: item.Number, Title: item.Title, CreatedAt: timestamppb.New(item.CreatedAt),
			ServiceId: item.ServiceID, ServiceName: item.ServiceName,
			StatusId: item.StatusID, StatusName: item.StatusName, StatusColor: item.StatusColor,
			Sla:        taskSLA(item.CertificateReadyAt, item.SLADueAt, item.ResultSubmittedAt, item.CompletedAt, item.FirstResponseAt, item.CreatedAt, now),
			PriorityId: item.PriorityID, PriorityName: item.PriorityName,
		})
	}
	if next != nil {
		response.NextCursor = &api.MyTasksCursor{CreatedAt: timestamppb.New(next.CreatedAt), Uuid: next.UUID}
		if filter.Completed != nil {
			response.NextCursor.UpdatedAt = timestamppb.New(next.ListUpdatedAt)
			response.NextCursor.Attention = next.Attention
		}
	}
	return connect.NewResponse(response), nil
}

func (c *TaskController) ListAssignedTasks(ctx context.Context, req *connect.Request[api.ListAssignedTasksRequest]) (*connect.Response[api.ListAssignedTasksResponse], error) {
	assignee, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	filter, err := readTaskListFilter(req.Msg.ServiceId, req.Msg.StatusId, req.Msg.PriorityId, req.Msg.CreatedFrom, req.Msg.CreatedBefore)
	if err != nil {
		return nil, err
	}
	var after *models.TaskListCursor
	if req.Msg.After != nil {
		after, err = readTaskListCursor(req.Msg.After.CreatedAt, req.Msg.After.Uuid)
		if err != nil {
			return nil, err
		}
	}

	rights, err := c.taskAccess(ctx, assignee)
	if err != nil {
		return nil, err
	}
	if !rights.CanExecute {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("executor access required"))
	}
	switch req.Msg.WorkGroup {
	case "", "open", "new", "working", "waiting", "returned", "review", "workflow":
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid work group"))
	}
	filter.WorkGroup = req.Msg.WorkGroup
	filter.OverdueOnly = req.Msg.OverdueOnly
	filter.DueBefore, err = taskListTimestamp(req.Msg.DueBefore, "due_before")
	if err != nil {
		return nil, err
	}
	tasks, next, err := c.service.ListAssigned(ctx, assignee.ID, filter, after, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err, "listing assigned tasks failed")
	}
	response := &api.ListAssignedTasksResponse{Tasks: make([]*api.AssignedTaskListItem, 0, len(tasks))}
	if filter.WorkGroup != "" && after == nil {
		response.GroupCounts, err = c.service.WorkGroups(ctx, assignee.ID, filter)
		if err != nil {
			return nil, c.rpcError(err, "loading work groups failed")
		}
	}
	now := time.Now()

	for _, item := range tasks {
		response.Tasks = append(response.Tasks, &api.AssignedTaskListItem{WorkGroup: item.WorkGroup,
			Uuid: item.UUID, Number: item.Number, Title: item.Title, CreatedAt: timestamppb.New(item.CreatedAt),
			ServiceId: item.ServiceID, ServiceName: item.ServiceName,
			StatusId: item.StatusID, StatusName: item.StatusName, StatusColor: item.StatusColor,
			Sla:        taskSLA(item.CertificateReadyAt, item.SLADueAt, item.ResultSubmittedAt, item.CompletedAt, item.FirstResponseAt, item.CreatedAt, now),
			PriorityId: item.PriorityID, PriorityName: item.PriorityName,
		})
	}
	if next != nil {
		response.NextCursor = &api.AssignedTasksCursor{CreatedAt: timestamppb.New(next.CreatedAt), Uuid: next.UUID}
	}
	return connect.NewResponse(response), nil
}

func (c *TaskController) ListQueueTasks(ctx context.Context, req *connect.Request[api.ListQueueTasksRequest]) (*connect.Response[api.ListQueueTasksResponse], error) {
	viewer, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	filter, err := readTaskListFilter(req.Msg.ServiceId, req.Msg.StatusId, req.Msg.PriorityId, req.Msg.CreatedFrom, req.Msg.CreatedBefore)
	if err != nil {
		return nil, err
	}
	filter.ApplicantDepartmentID, err = applicantDepartmentID(req.Msg.ApplicantDepartment)
	if err != nil {
		return nil, err
	}
	filter.DirectionID = req.Msg.DirectionId
	filter.PriorityFirst = req.Msg.PriorityFirst
	filter.AllQueues, filter.QueueActive = req.Msg.AllQueues, req.Msg.QueueActive
	switch req.Msg.Scope {
	case api.QueueTaskScope_QUEUE_TASK_SCOPE_UNSPECIFIED:
	case api.QueueTaskScope_QUEUE_TASK_SCOPE_OPEN:
		filter.QueueScope = models.QueueTaskOpen
	case api.QueueTaskScope_QUEUE_TASK_SCOPE_UNASSIGNED:
		filter.QueueScope = models.QueueTaskUnassigned
	case api.QueueTaskScope_QUEUE_TASK_SCOPE_OVERDUE:
		filter.QueueScope = models.QueueTaskOverdue
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid queue task scope"))
	}
	var after *models.TaskListCursor
	if req.Msg.After != nil {
		after, err = readTaskListCursor(req.Msg.After.CreatedAt, req.Msg.After.Uuid)
		if err != nil {
			return nil, err
		}
		after.PriorityOrder = req.Msg.After.PriorityOrder
	}

	if department := req.Msg.AssigneeDepartment; department != nil {
		filter.AssigneeIDs, _, err = c.departmentAssignees(ctx, viewer.ID, strings.TrimSpace(req.Msg.QueueCode), models.TaskSLASummaryFilter{
			ApplicantDepartmentID: filter.ApplicantDepartmentID,
			ServiceID:             filter.ServiceID, DirectionID: filter.DirectionID, StatusID: filter.StatusID,
			PriorityID: filter.PriorityID, CreatedFrom: filter.CreatedFrom, CreatedBefore: filter.CreatedBefore,
		}, *department)
		if err != nil {
			return nil, err
		}
	}
	tasks, next, err := c.service.ListQueue(ctx, viewer.ID, req.Msg.QueueCode, filter, after, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err, "listing queue tasks failed")
	}
	response := &api.ListQueueTasksResponse{Tasks: make([]*api.QueueTaskListItem, 0, len(tasks))}
	assignees := make(map[string]struct{})
	for _, item := range tasks {
		if item.AssigneeUUID != nil {
			assignees[*item.AssigneeUUID] = struct{}{}
		}
	}
	ids := make([]string, 0, len(assignees))
	for id := range assignees {
		ids = append(ids, id)
	}
	names := c.applicant.LookupUserNames(ctx, ids)

	now := time.Now()

	for _, item := range tasks {
		message := &api.QueueTaskListItem{
			QueueCode:      item.QueueCode,
			AssignmentOnly: item.Confidential,
			Uuid:           item.UUID, Number: item.Number, Title: item.Title, CreatedAt: timestamppb.New(item.CreatedAt),
			ServiceId: item.ServiceID, ServiceName: item.ServiceName,
			StatusId: item.StatusID, StatusName: item.StatusName, StatusColor: item.StatusColor,
			Sla:        taskSLA(item.CertificateReadyAt, item.SLADueAt, item.ResultSubmittedAt, item.CompletedAt, item.FirstResponseAt, item.CreatedAt, now),
			PriorityId: item.PriorityID, PriorityName: item.PriorityName, AssigneeUuid: item.AssigneeUUID,
		}
		if item.Confidential {
			message.Sla = nil
		}
		if item.AssigneeUUID != nil {
			message.AssigneeFullName = names[*item.AssigneeUUID]
		}
		response.Tasks = append(response.Tasks, message)
	}
	if next != nil {
		response.NextCursor = &api.QueueTasksCursor{CreatedAt: timestamppb.New(next.CreatedAt), Uuid: next.UUID, PriorityOrder: next.PriorityOrder}
	}
	return connect.NewResponse(response), nil
}

func readTaskListFilter(serviceID, statusID, priorityID *int64, createdFrom, createdBefore *timestamppb.Timestamp) (models.TaskListFilter, error) {
	from, err := taskListTimestamp(createdFrom, "created_from")
	if err != nil {
		return models.TaskListFilter{}, err
	}
	before, err := taskListTimestamp(createdBefore, "created_before")
	if err != nil {
		return models.TaskListFilter{}, err
	}
	return models.TaskListFilter{
		ServiceID: serviceID, StatusID: statusID, PriorityID: priorityID,
		CreatedFrom: from, CreatedBefore: before,
	}, nil
}

func taskListTimestamp(value *timestamppb.Timestamp, field string) (*time.Time, error) {
	if value == nil {
		return nil, nil
	}
	if err := value.CheckValid(); err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("invalid %s: %w", field, err))
	}
	converted := value.AsTime()
	return &converted, nil
}

func readTaskListCursor(timestamp *timestamppb.Timestamp, taskUUID string) (*models.TaskListCursor, error) {
	createdAt, err := taskListTimestamp(timestamp, "after.created_at")
	if err != nil {
		return nil, err
	}
	id, err := uuid.Parse(taskUUID)
	if createdAt == nil || err != nil || id == uuid.Nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("after requires a creation timestamp and task UUID"))
	}
	return &models.TaskListCursor{CreatedAt: *createdAt, UUID: id.String()}, nil
}
