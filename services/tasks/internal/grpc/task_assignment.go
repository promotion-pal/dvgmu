package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) ListEligibleAssignees(ctx context.Context, req *connect.Request[api.ListEligibleAssigneesRequest]) (*connect.Response[api.ListEligibleAssigneesResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	users, next, err := c.service.ListEligibleAssignees(ctx, actor.ID, req.Msg.Uuid, req.Msg.AfterUserUuid, req.Msg.PageSize, c.applicant.ActiveUserFullName)
	if err != nil {
		return nil, c.taskAssignmentError(err)
	}
	response := &api.ListEligibleAssigneesResponse{NextAfterUserUuid: next}
	for _, user := range users {
		response.UserUuids = append(response.UserUuids, user.UserUUID)
		response.Assignees = append(response.Assignees, &api.EligibleAssignee{UserUuid: user.UserUUID, FullName: user.FullName, OpenTasks: user.OpenTasks})
	}
	return connect.NewResponse(response), nil
}

func (c *TaskController) AssignTask(ctx context.Context, req *connect.Request[api.AssignTaskRequest]) (*connect.Response[api.AssignTaskResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	task, err := c.service.AssignTask(ctx, actor.ID, req.Msg.Uuid, req.Msg.AssigneeUuid, req.Msg.ExpectedVersion, req.Msg.ReplaceExisting, req.Msg.Reason, c.applicant.RequireActiveUser)
	if err != nil {
		return nil, c.taskAssignmentError(err)
	}
	return connect.NewResponse(&api.AssignTaskResponse{AssigneeUuid: *task.AssigneeUUID, Version: task.Version}), nil
}

func (c *TaskController) taskAssignmentError(err error) error {
	var rpcErr *connect.Error
	switch {
	case errors.As(err, &rpcErr):
		return rpcErr
	case errors.Is(err, storage.ErrTaskVersionConflict):
		return connect.NewError(connect.CodeAborted, err)
	case errors.Is(err, storage.ErrTaskAlreadyAssigned), errors.Is(err, storage.ErrAssigneeIneligible), errors.Is(err, storage.ErrTaskReassignmentUnavailable):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	default:
		return c.taskReadError(err, "task assignment operation failed")
	}
}
