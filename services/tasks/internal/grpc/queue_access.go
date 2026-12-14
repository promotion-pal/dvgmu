package grpc

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

type QueueAccessController struct {
	service      *service.QueueAccessService
	requireAdmin func(context.Context, http.Header) error
	log          *slog.Logger
}

func NewQueueAccessController(service *service.QueueAccessService, requireAdmin func(context.Context, http.Header) error, log *slog.Logger) *QueueAccessController {
	return &QueueAccessController{service: service, requireAdmin: requireAdmin, log: log}
}

func (c *QueueAccessController) GrantQueueViewAccess(ctx context.Context, req *connect.Request[api.GrantQueueViewAccessRequest]) (*connect.Response[api.GrantQueueViewAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.Grant(ctx, models.QueueViewPermission, req.Msg.QueueCode, req.Msg.UserUuid); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.GrantQueueViewAccessResponse{}), nil
}

func (c *QueueAccessController) ListQueueViewAccess(ctx context.Context, req *connect.Request[api.ListQueueViewAccessRequest]) (*connect.Response[api.ListQueueViewAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	users, next, err := c.service.List(ctx, models.QueueViewPermission, req.Msg.QueueCode, req.Msg.AfterUserUuid, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.ListQueueViewAccessResponse{UserUuids: users, NextAfterUserUuid: next}), nil
}

func (c *QueueAccessController) RevokeQueueViewAccess(ctx context.Context, req *connect.Request[api.RevokeQueueViewAccessRequest]) (*connect.Response[api.RevokeQueueViewAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.Revoke(ctx, models.QueueViewPermission, req.Msg.QueueCode, req.Msg.UserUuid); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.RevokeQueueViewAccessResponse{}), nil
}

func (c *QueueAccessController) GrantQueueAssignAccess(ctx context.Context, req *connect.Request[api.GrantQueueAssignAccessRequest]) (*connect.Response[api.GrantQueueAssignAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.Grant(ctx, models.QueueAssignPermission, req.Msg.QueueCode, req.Msg.UserUuid); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.GrantQueueAssignAccessResponse{}), nil
}

func (c *QueueAccessController) ListQueueAssignAccess(ctx context.Context, req *connect.Request[api.ListQueueAssignAccessRequest]) (*connect.Response[api.ListQueueAssignAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	users, next, err := c.service.List(ctx, models.QueueAssignPermission, req.Msg.QueueCode, req.Msg.AfterUserUuid, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.ListQueueAssignAccessResponse{UserUuids: users, NextAfterUserUuid: next}), nil
}

func (c *QueueAccessController) RevokeQueueAssignAccess(ctx context.Context, req *connect.Request[api.RevokeQueueAssignAccessRequest]) (*connect.Response[api.RevokeQueueAssignAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.Revoke(ctx, models.QueueAssignPermission, req.Msg.QueueCode, req.Msg.UserUuid); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.RevokeQueueAssignAccessResponse{}), nil
}

func (c *QueueAccessController) rpcError(err error) error {
	var rpcErr *connect.Error
	switch {
	case errors.As(err, &rpcErr):
		return rpcErr
	case errors.Is(err, service.ErrInvalidQueue):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		return connect.NewError(connect.CodeNotFound, errors.New("queue not found"))
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	default:
		c.log.Error("queue access operation failed", "error", err)
		return connect.NewError(connect.CodeInternal, errors.New("queue access operation failed"))
	}
}
