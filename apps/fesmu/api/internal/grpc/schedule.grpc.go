package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	pb "fesmu/contract/fesmu/service/v1"
)

type ScheduleHandler struct {
	service *service.ScheduleService
}

func ScheduleNewController(service *service.ScheduleService) *ScheduleHandler {
	return &ScheduleHandler{service: service}
}

func (h *ScheduleHandler) ScheduleFetch(
	ctx context.Context,
	req *connect.Request[pb.ScheduleFetchRequest],
) (*connect.Response[pb.ScheduleFetchResponse], error) {
	list, err := h.service.ScheduleFetch(ctx, models.ScheduleFilter{
		ProgramID: req.Msg.GetProgramId(),
		Course:    req.Msg.GetCourse(),
	})
	if err != nil {
		return nil, scheduleConnectError(err)
	}

	return connect.NewResponse(&pb.ScheduleFetchResponse{List: list}), nil
}

func (h *ScheduleHandler) ScheduleByID(
	ctx context.Context,
	req *connect.Request[pb.ScheduleByIDRequest],
) (*connect.Response[pb.ScheduleByIDResponse], error) {
	if req.Msg.GetId() == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id is required"))
	}

	item, err := h.service.ScheduleByID(ctx, req.Msg.GetId())
	if err != nil {
		return nil, scheduleConnectError(err)
	}

	return connect.NewResponse(&pb.ScheduleByIDResponse{Item: item}), nil
}

func (h *ScheduleHandler) ScheduleCreate(
	ctx context.Context,
	req *connect.Request[pb.ScheduleCreateRequest],
) (*connect.Response[pb.ScheduleCreateResponse], error) {
	if err := auth.RequireCan(ctx, auth.SectionSchedule, auth.ActionPost); err != nil {
		return nil, err
	}
	id, err := h.service.ScheduleCreate(ctx, req.Msg.GetItem())
	if err != nil {
		return nil, scheduleConnectError(err)
	}

	return connect.NewResponse(&pb.ScheduleCreateResponse{
		Success:    true,
		Message:    "schedule created",
		ScheduleId: id,
	}), nil
}

func (h *ScheduleHandler) ScheduleUpdate(
	ctx context.Context,
	req *connect.Request[pb.ScheduleUpdateRequest],
) (*connect.Response[pb.ScheduleUpdateResponse], error) {
	return h.scheduleUpdate(ctx, req, false)
}

func (h *ScheduleHandler) ScheduleUpdateVersioned(
	ctx context.Context,
	req *connect.Request[pb.ScheduleUpdateRequest],
) (*connect.Response[pb.ScheduleUpdateResponse], error) {
	return h.scheduleUpdate(ctx, req, true)
}

func (h *ScheduleHandler) scheduleUpdate(
	ctx context.Context,
	req *connect.Request[pb.ScheduleUpdateRequest],
	requireVersion bool,
) (*connect.Response[pb.ScheduleUpdateResponse], error) {
	if err := auth.RequireCan(ctx, auth.SectionSchedule, auth.ActionPost); err != nil {
		return nil, err
	}
	if err := h.service.ScheduleUpdate(ctx, req.Msg.GetItem(), requireVersion); err != nil {
		return nil, scheduleConnectError(err)
	}

	return connect.NewResponse(&pb.ScheduleUpdateResponse{
		Success: true,
		Message: "schedule updated",
	}), nil
}

func (h *ScheduleHandler) ScheduleDelete(
	ctx context.Context,
	req *connect.Request[pb.ScheduleDeleteRequest],
) (*connect.Response[pb.ScheduleDeleteResponse], error) {
	if err := auth.RequireCan(ctx, auth.SectionSchedule, auth.ActionPost); err != nil {
		return nil, err
	}
	if req.Msg.GetId() == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id is required"))
	}

	if err := h.service.ScheduleDelete(ctx, req.Msg.GetId()); err != nil {
		return nil, scheduleConnectError(err)
	}

	return connect.NewResponse(&pb.ScheduleDeleteResponse{
		Success: true,
		Message: "schedule deleted",
	}), nil
}

func scheduleConnectError(err error) error {
	switch {
	case errors.Is(err, models.ErrScheduleInvalid):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, models.ErrScheduleNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, models.ErrScheduleStale):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	default:
		return connect.NewError(connect.CodeInternal, err)
	}
}
