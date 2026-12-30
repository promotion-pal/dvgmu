package grpc

import (
	"context"
	"errors"
	"net/http"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	api "fesmu/contract/tasks/service"
)

func (c *ServiceSettingsController) checkSettingsAdmin(ctx context.Context, header http.Header) error {
	if c.requireAdmin == nil {
		return connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	return c.requireAdmin(ctx, header)
}

func (c *ServiceSettingsController) ListAvailableRooms(ctx context.Context, req *connect.Request[api.ListAvailableRoomsRequest]) (*connect.Response[api.ListAvailableRoomsResponse], error) {
	page, err := c.service.ListAvailableRooms(ctx, req.Msg.AfterId)
	if err != nil {
		return nil, c.roomError(err)
	}
	response := &api.ListAvailableRoomsResponse{NextAfterId: page.NextAfterId}
	for _, record := range page.Rooms {
		if room := record.GetRoom(); room != nil && !record.GetArchived() {
			response.Rooms = append(response.Rooms, &api.ServiceRoom{Id: room.Id, Name: room.Name, Location: room.GetLocation(), TypeCode: room.GetTypeCode(), Bookable: room.GetProfile().GetBookable()})
		}
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) GetServiceRooms(ctx context.Context, req *connect.Request[api.GetServiceRoomsRequest]) (*connect.Response[api.GetServiceRoomsResponse], error) {
	if err := c.checkSettingsAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	mode, rooms, err := c.service.GetRooms(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.roomError(err)
	}
	return connect.NewResponse(serviceRoomsResponse(mode, rooms)), nil
}

func (c *ServiceSettingsController) UpdateServiceRooms(ctx context.Context, req *connect.Request[api.UpdateServiceRoomsRequest]) (*connect.Response[api.GetServiceRoomsResponse], error) {
	if err := c.checkSettingsAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	mode := roomModeFromRequest(req.Msg.Mode, len(req.Msg.RoomIds))
	rooms, err := c.service.UpdateRooms(ctx, req.Msg.ServiceId, mode, req.Msg.RoomIds)
	if err != nil {
		return nil, c.roomError(err)
	}
	return connect.NewResponse(serviceRoomsResponse(mode, rooms)), nil
}

func (c *ServiceSettingsController) roomError(err error) error {
	switch {
	case errors.Is(err, service.ErrInvalidRoomSelection), errors.Is(err, service.ErrInvalidRoomMode):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, service.ErrInactiveRoomSelection):
		return connect.NewError(connect.CodeFailedPrecondition, service.ErrInactiveRoomSelection)
	case errors.Is(err, service.ErrFacilitiesUnavailable):
		c.log.Warn("facilities request failed", "error", err)
		return connect.NewError(connect.CodeUnavailable, service.ErrFacilitiesUnavailable)
	default:
		return c.rpcError(err)
	}
}

func serviceRoomsResponse(mode models.ServiceRoomMode, rooms []models.ServiceRoom) *api.GetServiceRoomsResponse {
	response := &api.GetServiceRoomsResponse{Mode: api.ServiceRoomMode_SERVICE_ROOM_MODE_NONE}
	switch mode {
	case models.ServiceRoomAny:
		response.Mode = api.ServiceRoomMode_SERVICE_ROOM_MODE_ANY
	case models.ServiceRoomSelected:
		response.Mode = api.ServiceRoomMode_SERVICE_ROOM_MODE_SELECTED
	}
	for _, room := range rooms {
		response.Rooms = append(response.Rooms, &api.ServiceRoom{Id: room.RoomID, Name: room.RoomName})
	}
	return response
}

func roomModeFromRequest(mode api.ServiceRoomMode, count int) models.ServiceRoomMode {
	switch mode {
	case api.ServiceRoomMode_SERVICE_ROOM_MODE_NONE:
		return models.ServiceRoomNone
	case api.ServiceRoomMode_SERVICE_ROOM_MODE_ANY:
		return models.ServiceRoomAny
	case api.ServiceRoomMode_SERVICE_ROOM_MODE_SELECTED:
		return models.ServiceRoomSelected
	case api.ServiceRoomMode_SERVICE_ROOM_MODE_UNSPECIFIED:
		if count > 0 {
			return models.ServiceRoomSelected
		}
		return models.ServiceRoomNone
	default:
		return ""
	}
}
