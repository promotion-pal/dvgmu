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

type DirectionAccessController struct {
	service      *service.DirectionAccessService
	requireAdmin func(context.Context, http.Header) error
	log          *slog.Logger
}

func NewDirectionAccessController(service *service.DirectionAccessService, requireAdmin func(context.Context, http.Header) error, log *slog.Logger) *DirectionAccessController {
	return &DirectionAccessController{service: service, requireAdmin: requireAdmin, log: log}
}

func (c *DirectionAccessController) GrantDirectionAccess(ctx context.Context, req *connect.Request[api.GrantDirectionAccessRequest]) (*connect.Response[api.GrantDirectionAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.Grant(ctx, req.Msg.DirectionId, directionAccessRole(req.Msg.Role), req.Msg.UserUuid); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.GrantDirectionAccessResponse{}), nil
}

func (c *DirectionAccessController) ListDirectionAccess(ctx context.Context, req *connect.Request[api.ListDirectionAccessRequest]) (*connect.Response[api.ListDirectionAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	users, next, err := c.service.List(ctx, req.Msg.DirectionId, directionAccessRole(req.Msg.Role), req.Msg.AfterUserUuid, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.ListDirectionAccessResponse{UserUuids: users, NextAfterUserUuid: next}), nil
}

func (c *DirectionAccessController) RevokeDirectionAccess(ctx context.Context, req *connect.Request[api.RevokeDirectionAccessRequest]) (*connect.Response[api.RevokeDirectionAccessResponse], error) {
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.Revoke(ctx, req.Msg.DirectionId, directionAccessRole(req.Msg.Role), req.Msg.UserUuid); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.RevokeDirectionAccessResponse{}), nil
}

func (c *DirectionAccessController) rpcError(err error) error {
	var rpcErr *connect.Error
	switch {
	case errors.As(err, &rpcErr):
		return rpcErr
	case errors.Is(err, service.ErrInvalidDirection):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, gorm.ErrRecordNotFound), errors.Is(err, gorm.ErrForeignKeyViolated):
		return connect.NewError(connect.CodeNotFound, errors.New("direction not found"))
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	default:
		c.log.Error("direction access operation failed", "error", err)
		return connect.NewError(connect.CodeInternal, errors.New("direction access operation failed"))
	}
}

func directionAccessRole(role api.DirectionAccessRole) models.DirectionAccessRole {
	switch role {
	case api.DirectionAccessRole_DIRECTION_ACCESS_ROLE_ASSIGNER:
		return models.DirectionAssigner
	case api.DirectionAccessRole_DIRECTION_ACCESS_ROLE_EXECUTOR:
		return models.DirectionExecutor
	case api.DirectionAccessRole_DIRECTION_ACCESS_ROLE_REGISTRAR:
		return models.DirectionRegistrar
	case api.DirectionAccessRole_DIRECTION_ACCESS_ROLE_PRIORITY_EDITOR:
		return models.DirectionPriorityEditor
	case api.DirectionAccessRole_DIRECTION_ACCESS_ROLE_DEADLINE_EDITOR:
		return models.DirectionDeadlineEditor
	default:
		return ""
	}
}
