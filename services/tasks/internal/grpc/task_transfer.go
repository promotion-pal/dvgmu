package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) TransferTask(ctx context.Context, req *connect.Request[api.TransferTaskRequest]) (*connect.Response[api.TransferTaskResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	task, err := c.service.TransferTask(ctx, actor.ID, req.Msg.Uuid, req.Msg.TargetQueueCode, req.Msg.Reason, req.Msg.ExpectedVersion)
	if err != nil {
		return nil, c.taskTransferError(err)
	}
	return connect.NewResponse(&api.TransferTaskResponse{QueueCode: *task.QueueID, Version: task.Version}), nil
}

func (c *TaskController) ListTransferTargets(ctx context.Context, req *connect.Request[api.ListTransferTargetsRequest]) (*connect.Response[api.ListTransferTargetsResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	queues, next, err := c.service.ListTransferTargets(ctx, actor.ID, req.Msg.Uuid, req.Msg.AfterCode, req.Msg.PageSize)
	if err != nil {
		return nil, c.taskTransferError(err)
	}
	return connect.NewResponse(&api.ListTransferTargetsResponse{Queues: queueMessages(queues), NextAfterCode: next}), nil
}

func (c *TaskController) taskTransferError(err error) error {
	if errors.Is(err, storage.ErrTaskTransferUnavailable) || errors.Is(err, storage.ErrTransferQueueUnavailable) {
		return connect.NewError(connect.CodeFailedPrecondition, err)
	}
	return c.taskReadError(err, "task transfer operation failed")
}
