package grpc

import (
	"context"
	"errors"
	"net/http"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
)

func (c *QueueController) GetReviewQueue(ctx context.Context, req *connect.Request[api.GetReviewQueueRequest]) (*connect.Response[api.GetReviewQueueResponse], error) {
	if err := c.requireReviewAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	code, err := c.service.GetReviewQueue(ctx)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.GetReviewQueueResponse{QueueCode: code}), nil
}

func (c *QueueController) UpdateReviewQueue(ctx context.Context, req *connect.Request[api.UpdateReviewQueueRequest]) (*connect.Response[api.UpdateReviewQueueResponse], error) {
	if err := c.requireReviewAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	code, err := c.service.UpdateReviewQueue(ctx, req.Msg.QueueCode)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateReviewQueueResponse{QueueCode: code}), nil
}

func (c *QueueController) requireReviewAdmin(ctx context.Context, header http.Header) error {
	if c.viewer == nil {
		return connect.NewError(connect.CodeUnimplemented, errors.New("queue session authentication is not configured"))
	}
	return c.viewer.RequireAdmin(ctx, header)
}

func (c *QueueController) RecoverReviewTask(ctx context.Context, req *connect.Request[api.RecoverReviewTaskRequest]) (*connect.Response[api.RecoverReviewTaskResponse], error) {
	if c.viewer == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("queue session authentication is not configured"))
	}
	viewer, err := c.viewer.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if !viewer.IsAdmin {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("administrator required"))
	}
	if err := c.service.RecoverReviewTask(ctx, viewer.ID, req.Msg.Number, req.Msg.ExpectedQueueCode); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.RecoverReviewTaskResponse{}), nil
}
