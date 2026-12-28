package grpc

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

type ServiceSettingsController struct {
	service           *service.ServiceSettingsService
	log               *slog.Logger
	requireAdmin      func(context.Context, http.Header) error
	requireActiveUser func(context.Context, string) error
}

func NewServiceSettingsController(service *service.ServiceSettingsService, requireAdmin func(context.Context, http.Header) error, requireActiveUser func(context.Context, string) error, log *slog.Logger) *ServiceSettingsController {
	return &ServiceSettingsController{service: service, requireAdmin: requireAdmin, requireActiveUser: requireActiveUser, log: log}
}

func (c *ServiceSettingsController) GetServiceSettings(ctx context.Context, req *connect.Request[api.GetServiceSettingsRequest]) (*connect.Response[api.GetServiceSettingsResponse], error) {
	settings, err := c.service.Get(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.GetServiceSettingsResponse{ServiceId: settings.ServiceID}
	if settings.InitialStatusID != 0 {
		response.Settings = &api.ServiceSettings{
			InitialStatusId: settings.InitialStatusID, DefaultPriorityId: settings.DefaultPriorityID,
		}
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) UpdateServiceSettings(ctx context.Context, req *connect.Request[api.UpdateServiceSettingsRequest]) (*connect.Response[api.UpdateServiceSettingsResponse], error) {
	settings := models.ServiceSettings{
		ServiceID:         req.Msg.ServiceId,
		InitialStatusID:   req.Msg.Settings.GetInitialStatusId(),
		DefaultPriorityID: req.Msg.Settings.GetDefaultPriorityId(),
	}
	if err := c.service.Update(ctx, settings); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateServiceSettingsResponse{
		ServiceId: settings.ServiceID,
		Settings: &api.ServiceSettings{
			InitialStatusId: settings.InitialStatusID, DefaultPriorityId: settings.DefaultPriorityID,
		},
	}), nil
}

func (c *ServiceSettingsController) rpcError(err error) error {
	switch {
	case errors.Is(err, storage.ErrJournalOptions), errors.Is(err, storage.ErrJournalSettings), errors.Is(err, service.ErrInvalidServiceSettings), errors.Is(err, service.ErrInvalidStartTransition), errors.Is(err, service.ErrInvalidCompleteTransition):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		return connect.NewError(connect.CodeNotFound, errors.New("service not found"))
	case errors.Is(err, storage.ErrDisputeReturnPath), errors.Is(err, storage.ErrResultDisputeUnavailable), errors.Is(err, storage.ErrResultReviewUnavailable), errors.Is(err, storage.ErrInitialStatusUnavailable), errors.Is(err, storage.ErrDefaultPriorityUnavailable), errors.Is(err, storage.ErrStartStatusesUnavailable), errors.Is(err, storage.ErrCompleteStatusesUnavailable):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	default:
		c.log.Error("service settings operation failed", "error", err)
		return connect.NewError(connect.CodeInternal, errors.New("service settings operation failed"))
	}
}

func (c *ServiceSettingsController) GetStartTaskTransition(ctx context.Context, req *connect.Request[api.GetStartTaskTransitionRequest]) (*connect.Response[api.GetStartTaskTransitionResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	transition, err := c.service.GetStartTransition(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.GetStartTaskTransitionResponse{ServiceId: transition.ServiceID}
	if transition.FromStatusID != 0 {
		response.Transition = &api.StartTaskTransition{FromStatusId: transition.FromStatusID, ToStatusId: transition.ToStatusID}
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) UpdateStartTaskTransition(ctx context.Context, req *connect.Request[api.UpdateStartTaskTransitionRequest]) (*connect.Response[api.UpdateStartTaskTransitionResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	var transition *models.ServiceStartTransition
	if config := req.Msg.Transition; config != nil {
		transition = &models.ServiceStartTransition{FromStatusID: config.FromStatusId, ToStatusID: config.ToStatusId}
	}
	if err := c.service.UpdateStartTransition(ctx, req.Msg.ServiceId, transition); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateStartTaskTransitionResponse{ServiceId: req.Msg.ServiceId, Transition: req.Msg.Transition}), nil
}

func (c *ServiceSettingsController) GetCompleteTaskTransition(ctx context.Context, req *connect.Request[api.GetCompleteTaskTransitionRequest]) (*connect.Response[api.GetCompleteTaskTransitionResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	transition, err := c.service.GetCompleteTransition(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.GetCompleteTaskTransitionResponse{ServiceId: transition.ServiceID}
	if transition.FromStatusID != 0 {
		response.Transition = &api.CompleteTaskTransition{FromStatusId: transition.FromStatusID, ToStatusId: transition.ToStatusID}
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) UpdateCompleteTaskTransition(ctx context.Context, req *connect.Request[api.UpdateCompleteTaskTransitionRequest]) (*connect.Response[api.UpdateCompleteTaskTransitionResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	var transition *models.ServiceCompleteTransition
	if config := req.Msg.Transition; config != nil {
		transition = &models.ServiceCompleteTransition{FromStatusID: config.FromStatusId, ToStatusID: config.ToStatusId}
	}
	if err := c.service.UpdateCompleteTransition(ctx, req.Msg.ServiceId, transition); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateCompleteTaskTransitionResponse{ServiceId: req.Msg.ServiceId, Transition: req.Msg.Transition}), nil
}
