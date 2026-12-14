package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
)

func (c *ServiceSettingsController) GetAutoPriorityRules(ctx context.Context, req *connect.Request[api.GetAutoPriorityRulesRequest]) (*connect.Response[api.AutoPriorityRules], error) {
	if err := c.checkSettingsAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if req.Msg.ServiceId <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("service_id must be positive"))
	}
	config, err := c.service.GetAutoPriorityRules(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(config), nil
}

func (c *ServiceSettingsController) UpdateAutoPriorityRules(ctx context.Context, req *connect.Request[api.UpdateAutoPriorityRulesRequest]) (*connect.Response[api.AutoPriorityRules], error) {
	if err := c.checkSettingsAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if req.Msg.ServiceId <= 0 || req.Msg.Config == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("укажите услугу и правила"))
	}
	if err := c.service.UpdateAutoPriorityRules(ctx, req.Msg.ServiceId, req.Msg.Config); err != nil {
		if errors.Is(err, storage.ErrInvalidAutoPriority) {
			return nil, connect.NewError(connect.CodeInvalidArgument, err)
		}
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(req.Msg.Config), nil
}
