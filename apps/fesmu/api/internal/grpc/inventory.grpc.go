package grpc

import (
	"context"
	"errors"
	"math"
	"slices"
	"strings"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgconn"
	"google.golang.org/protobuf/types/known/timestamppb"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	pb "fesmu/contract/fesmu/service/v1"
)

type InventoryHandler struct {
	service *service.InventoryService
}

func InventoryNewController(service *service.InventoryService) *InventoryHandler {
	return &InventoryHandler{service: service}
}

func (h *InventoryHandler) InventoryEmployeeSearch(
	ctx context.Context,
	req *connect.Request[pb.InventoryEmployeeSearchRequest],
) (*connect.Response[pb.InventoryEmployeeSearchResponse], error) {
	page, err := h.service.InventoryEmployeeSearch(ctx, req.Msg.Query, req.Msg.Offset)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(page), nil
}

func (h *InventoryHandler) InventoryRoomFetch(
	ctx context.Context,
	_ *connect.Request[pb.InventoryRoomFetchRequest],
) (*connect.Response[pb.InventoryRoomFetchResponse], error) {
	rooms, err := h.service.InventoryRoomFetch(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.InventoryRoomFetchResponse{Rooms: rooms}), nil
}

func (h *InventoryHandler) InventoryFetch(
	ctx context.Context,
	req *connect.Request[pb.InventoryFetchRequest],
) (*connect.Response[pb.InventoryFetchResponse], error) {
	if req.Msg.InfrastructureId != nil || len(req.Msg.ProtoReflect().GetUnknown()) > 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("неподдерживаемый фильтр помещения"))
	}
	if req.Msg.RoomId != nil && (strings.TrimSpace(*req.Msg.RoomId) == "" || req.Msg.Unmapped) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("некорректный фильтр помещения"))
	}
	list, err := h.service.InventoryFetch(ctx, req.Msg.RoomId, req.Msg.Unmapped)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	resp := &pb.InventoryFetchResponse{}
	for _, item := range list {
		resp.List = append(resp.List, item.ToProto())
	}

	return connect.NewResponse(resp), nil
}

func inventoryWriteError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return connect.NewError(connect.CodeAlreadyExists, errors.New("инвентарный номер уже используется"))
	}
	var rpcErr *connect.Error
	if errors.As(err, &rpcErr) {
		return rpcErr
	}
	return connect.NewError(connect.CodeInternal, errors.New("не удалось сохранить объект инвентаря"))
}

func validatePurchase(price float64, date *timestamppb.Timestamp, paths []string) error {
	if (len(paths) == 0 || slices.Contains(paths, "purchase_price")) && (math.IsNaN(price) || math.IsInf(price, 0) || price < 0) {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("некорректная цена покупки"))
	}
	if (len(paths) == 0 || slices.Contains(paths, "purchase_date")) && date != nil && !date.IsValid() {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("некорректная дата покупки"))
	}
	return nil
}

func (h *InventoryHandler) InventoryCreate(
	ctx context.Context,
	req *connect.Request[pb.InventoryCreateRequest],
) (*connect.Response[pb.InventoryCreateResponse], error) {
	if req.Msg.GetInfrastructureId() != 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("для назначения помещения используйте room_id"))
	}
	if strings.TrimSpace(req.Msg.Title) == "" || strings.TrimSpace(req.Msg.InventoryNumber) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("title and inventory_number are required"))
	}

	if err := validatePurchase(req.Msg.GetPurchasePrice(), req.Msg.PurchaseDate, nil); err != nil {
		return nil, err
	}

	params := models.InventoryCreateParams{
		Title:             req.Msg.GetTitle(),
		Description:       req.Msg.GetDescription(),
		InventoryNumber:   req.Msg.GetInventoryNumber(),
		SerialNumber:      req.Msg.GetSerialNumber(),
		PurchasePrice:     req.Msg.PurchasePrice,
		RoomID:            req.Msg.RoomId,
		ResponsibleUserID: req.Msg.GetResponsibleUserId(),
		Status:            req.Msg.GetStatus(),
		Type:              req.Msg.GetType(),
	}
	if req.Msg.GetPurchaseDate() != nil {
		t := req.Msg.GetPurchaseDate().AsTime()
		params.PurchaseDate = &t
	}

	id, err := h.service.InventoryCreate(ctx, params)
	if err != nil {
		return nil, inventoryWriteError(err)
	}

	return connect.NewResponse(&pb.InventoryCreateResponse{
		Success:     true,
		Message:     "inventory created",
		InventoryId: id,
	}), nil
}

func (h *InventoryHandler) InventoryByID(
	ctx context.Context,
	req *connect.Request[pb.InventoryByIDRequest],
) (*connect.Response[pb.InventoryByIDResponse], error) {
	if req.Msg.GetId() == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id is required"))
	}

	item, err := h.service.InventoryByID(ctx, req.Msg.GetId())
	if err != nil {
		if errors.Is(err, models.ErrInventoryNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, err)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	return connect.NewResponse(&pb.InventoryByIDResponse{
		Entity: item.ToProto(),
	}), nil
}

func (h *InventoryHandler) InventoryUpdate(
	ctx context.Context,
	req *connect.Request[pb.InventoryUpdateRequest],
) (*connect.Response[pb.InventoryUpdateResponse], error) {
	if req.Msg.GetId() == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id is required"))
	}

	if req.Msg.GetInfrastructureId() != 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("для назначения помещения используйте room_id"))
	}
	mask := req.Msg.UpdateMask
	paths := mask.GetPaths()
	if mask != nil && len(paths) == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("empty update mask"))
	}
	for _, path := range paths {
		switch path {
		case "title", "inventory_number", "description", "serial_number", "purchase_price", "purchase_date", "responsible_user_id", "status", "type":
		case "room_id":
			if req.Msg.RoomId == nil {
				return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("room_id is required"))
			}
		default:
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid inventory update field"))
		}
	}
	selected := func(field string) bool { return mask == nil || slices.Contains(paths, field) }
	if selected("title") && strings.TrimSpace(req.Msg.Title) == "" || selected("inventory_number") && strings.TrimSpace(req.Msg.InventoryNumber) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("title and inventory_number are required"))
	}

	if err := validatePurchase(req.Msg.GetPurchasePrice(), req.Msg.PurchaseDate, paths); err != nil {
		return nil, err
	}

	params := models.InventoryCreateParams{
		Title:             req.Msg.GetTitle(),
		Description:       req.Msg.GetDescription(),
		InventoryNumber:   req.Msg.GetInventoryNumber(),
		SerialNumber:      req.Msg.GetSerialNumber(),
		PurchasePrice:     req.Msg.PurchasePrice,
		RoomID:            req.Msg.RoomId,
		ResponsibleUserID: req.Msg.GetResponsibleUserId(),
		Status:            req.Msg.GetStatus(),
		Type:              req.Msg.GetType(),
	}
	if req.Msg.GetPurchaseDate() != nil {
		t := req.Msg.GetPurchaseDate().AsTime()
		params.PurchaseDate = &t
	}

	if !selected("room_id") {
		params.RoomID = nil
	}
	if err := h.service.InventoryUpdate(ctx, req.Msg.GetId(), params, paths); err != nil {
		if errors.Is(err, models.ErrInventoryNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, err)
		}
		return nil, inventoryWriteError(err)
	}

	return connect.NewResponse(&pb.InventoryUpdateResponse{
		Success: true,
		Message: "inventory updated",
	}), nil
}

func (h *InventoryHandler) InventoryDelete(
	ctx context.Context,
	req *connect.Request[pb.InventoryDeleteRequest],
) (*connect.Response[pb.InventoryDeleteResponse], error) {
	if req.Msg.GetId() == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id is required"))
	}

	if err := h.service.InventoryDelete(ctx, req.Msg.GetId()); err != nil {
		if errors.Is(err, models.ErrInventoryNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, err)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	return connect.NewResponse(&pb.InventoryDeleteResponse{
		Success: true,
		Message: "inventory deleted",
	}), nil
}
