package grpc

import (
	"context"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) StartTask(ctx context.Context, req *connect.Request[api.StartTaskRequest]) (*connect.Response[api.StartTaskResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	task, err := c.service.StartTask(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion)
	if err != nil {
		return nil, c.taskReadError(err, "starting task failed")
	}
	return connect.NewResponse(&api.StartTaskResponse{
		StatusId: *task.StatusID, Version: task.Version, UpdatedAt: timestamppb.New(task.UpdatedAt),
	}), nil
}

func (c *TaskController) CompleteTask(ctx context.Context, req *connect.Request[api.CompleteTaskRequest]) (*connect.Response[api.CompleteTaskResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	task, err := c.service.CompleteTask(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, req.Msg.Result)
	if err != nil {
		return nil, c.taskReadError(err, "completing task failed")
	}
	response := &api.CompleteTaskResponse{StatusId: *task.StatusID, Version: task.Version}
	if task.CompletedAt != nil {
		response.CompletedAt = timestamppb.New(*task.CompletedAt)
	}
	if task.ReviewDueAt != nil {
		response.ReviewDueAt = timestamppb.New(*task.ReviewDueAt)
	}
	if task.DisputeDueAt != nil {
		response.DisputeDueAt = timestamppb.New(*task.DisputeDueAt)
	}
	return connect.NewResponse(response), nil
}
