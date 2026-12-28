package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) DisputeTaskResult(ctx context.Context, req *connect.Request[api.DisputeTaskResultRequest]) (*connect.Response[api.DisputeTaskResultResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	task, err := c.service.DisputeResult(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, req.Msg.Reason)
	if err != nil {
		return nil, c.taskReadError(err, "disputing task result failed")
	}
	return connect.NewResponse(&api.DisputeTaskResultResponse{StatusId: *task.StatusID, Version: task.Version}), nil
}

func (c *ServiceSettingsController) GetResultDisputeSettings(ctx context.Context, req *connect.Request[api.GetResultDisputeSettingsRequest]) (*connect.Response[api.GetResultDisputeSettingsResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	config, err := c.service.GetResultDisputeSettings(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.GetResultDisputeSettingsResponse{}
	if config.ReturnStatusID != 0 {
		response.Settings = &api.ResultDisputeSettings{ReturnStatusId: config.ReturnStatusID, DisputeTimeoutMinutes: config.DisputeTimeoutMinutes}
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) UpdateResultDisputeSettings(ctx context.Context, req *connect.Request[api.UpdateResultDisputeSettingsRequest]) (*connect.Response[api.UpdateResultDisputeSettingsResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	var config *models.ServiceResultDisputeSettings
	if settings := req.Msg.Settings; settings != nil {
		config = &models.ServiceResultDisputeSettings{ReturnStatusID: settings.ReturnStatusId, DisputeTimeoutMinutes: settings.DisputeTimeoutMinutes}
	}
	if err := c.service.UpdateResultDisputeSettings(ctx, req.Msg.ServiceId, config); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateResultDisputeSettingsResponse{Settings: req.Msg.Settings}), nil
}
