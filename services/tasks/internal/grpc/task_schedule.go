package grpc

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) UpdateTaskPriority(ctx context.Context, req *connect.Request[api.UpdateTaskPriorityRequest]) (*connect.Response[api.UpdateTaskPriorityResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	task, err := c.service.UpdateSchedule(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, &req.Msg.PriorityId, nil)
	if err != nil {
		return nil, c.taskReadError(err, "updating task priority failed")
	}
	return connect.NewResponse(&api.UpdateTaskPriorityResponse{Version: task.Version, PriorityId: *task.PriorityID}), nil
}

func (c *TaskController) UpdateTaskDeadline(ctx context.Context, req *connect.Request[api.UpdateTaskDeadlineRequest]) (*connect.Response[api.UpdateTaskDeadlineResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	due, err := taskListTimestamp(req.Msg.GetDueAt(), "due_at")
	if err != nil {
		return nil, err
	}
	if due == nil && !req.Msg.GetClear() {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("provide due_at or clear=true"))
	}
	task, err := c.service.UpdateSchedule(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, nil, due)
	if err != nil {
		return nil, c.taskReadError(err, "updating task deadline failed")
	}
	return connect.NewResponse(&api.UpdateTaskDeadlineResponse{Version: task.Version, DueAt: optionalTimestamp(task.SLADueAt)}), nil
}

func optionalTimestamp(value *time.Time) *timestamppb.Timestamp {
	if value == nil {
		return nil
	}
	return timestamppb.New(*value)
}
