package grpc

import (
	"context"
	"dvgmu/api/internal/storage"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	entity "fesmu/contract/fesmu/entity/v1"
	enum "fesmu/contract/fesmu/enum/v1"
	pb "fesmu/contract/fesmu/service/v1"
)

type HallHandler struct {
	Settings *storage.HallStorage
	LinkRoom func(context.Context, int64, string, string) error
	service  *service.HallService
}

func HallNewController(service *service.HallService) *HallHandler {
	return &HallHandler{service: service}
}

func (h *HallHandler) HallRoomLinksFetch(ctx context.Context, req *connect.Request[pb.HallFetchRequest]) (*connect.Response[pb.HallFetchResponse], error) {
	if err := auth.RequireCan(ctx, auth.SectionHalls, auth.ActionPost); err != nil {
		return nil, err
	}
	if err := auth.RequireCan(ctx, auth.SectionInfrastructure, auth.ActionFetch); err != nil {
		return nil, err
	}
	return h.fetchHallList(ctx, true)
}

func (h *HallHandler) HallRoomLink(ctx context.Context, req *connect.Request[pb.HallRoomLinkRequest]) (*connect.Response[pb.HallFetchResponse], error) {
	if err := auth.RequireCan(ctx, auth.SectionHalls, auth.ActionPost); err != nil {
		return nil, err
	}
	if err := auth.RequireCan(ctx, auth.SectionInfrastructure, auth.ActionFetch); err != nil {
		return nil, err
	}
	if h.LinkRoom == nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("нет доступа к реестру"))
	}
	if req.Msg.HallId < 0 || strings.TrimSpace(req.Msg.RoomId) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, models.ErrHallBookingInvalid)
	}
	err := h.LinkRoom(ctx, req.Msg.HallId, strings.TrimSpace(req.Msg.RoomId), strings.TrimSpace(req.Msg.ClassRoom))
	if err != nil {
		if errors.Is(err, models.ErrHallBookingInvalid) {
			return nil, connect.NewError(connect.CodeInvalidArgument, err)
		}
		if connect.CodeOf(err) == connect.CodeUnavailable {
			return nil, err
		}
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("Не удалось связать помещение. Проверьте существующие привязки зала и класса."))
	}
	return h.HallFetch(ctx, connect.NewRequest(&pb.HallFetchRequest{}))
}

func (h *HallHandler) HallFetch(
	ctx context.Context,
	req *connect.Request[pb.HallFetchRequest],
) (*connect.Response[pb.HallFetchResponse], error) {
	return h.fetchHallList(ctx, false)
}
func (h *HallHandler) fetchHallList(ctx context.Context, includeLinks bool) (*connect.Response[pb.HallFetchResponse], error) {
	list, err := h.service.HallFetch(ctx)
	if err != nil {
		return nil, hallRPCError(err)
	}

	cfg, err := h.rules(ctx)
	if err != nil {
		return nil, err
	}
	_, signed := auth.UserFromContext(ctx)
	access := map[*pb.HallRules]bool{}
	resp := &pb.HallFetchResponse{List: make([]*entity.Hall, 0, len(list))}
	for _, item := range list {
		hall := item.ToProto()
		if !includeLinks {
			if h.Settings != nil {
				rules := storage.HallRulesFor(cfg, item.ID)
				hall.CalendarHidden = rules.PrivateCalendar && !signed
				allowed, known := access[rules]
				if !known {
					allowed, err = h.Settings.Allowed(ctx, rules, false)
					if err != nil {
						allowed = false
					}
					access[rules] = allowed
				}
				hall.Unavailable = hall.Unavailable || !allowed
			}
			hall.RoomId = ""
			hall.ClassRoom = ""
		}
		resp.List = append(resp.List, hall)
	}

	return connect.NewResponse(resp), nil
}

// HallBookingFetch is the staff view: organizer and contact included.
func (h *HallHandler) HallBookingFetch(
	ctx context.Context,
	req *connect.Request[pb.HallBookingFetchRequest],
) (*connect.Response[pb.HallBookingFetchResponse], error) {
	return h.hallBookingFetch(ctx, req.Msg, (*models.HallBooking).ToProto, false)
}

// HallBookingPublicFetch is open without a login, so it never carries who
// booked the hall — only what is booked and when.
func (h *HallHandler) HallBookingPublicFetch(
	ctx context.Context,
	req *connect.Request[pb.HallBookingFetchRequest],
) (*connect.Response[pb.HallBookingFetchResponse], error) {
	return h.hallBookingFetch(ctx, req.Msg, (*models.HallBooking).ToPublicProto, true)
}

func (h *HallHandler) hallBookingFetch(
	ctx context.Context,
	msg *pb.HallBookingFetchRequest,
	toProto func(*models.HallBooking) *entity.HallBooking,
	approvedOnly bool,
) (*connect.Response[pb.HallBookingFetchResponse], error) {
	list, err := h.service.HallBookingFetch(ctx, models.HallBookingFilter{
		HallID:       msg.GetHallId(),
		DateFrom:     msg.GetDateFrom(),
		DateTo:       msg.GetDateTo(),
		ApprovedOnly: approvedOnly,
	})
	if err != nil {
		return nil, hallRPCError(err)
	}

	cfg, err := h.rules(ctx)
	if err != nil {
		return nil, err
	}
	_, signed := auth.UserFromContext(ctx)
	allowed := map[*pb.HallRules]bool{}
	visible := func(id int64) (*pb.HallRules, error) {
		r := storage.HallRulesFor(cfg, id)
		if approvedOnly {
			if r.PrivateCalendar && !signed {
				return nil, nil
			}
		} else if h.Settings != nil {
			if _, ok := allowed[r]; !ok {
				ok, err := h.Settings.Allowed(ctx, r, true)
				if err != nil {
					return nil, err
				}
				allowed[r] = ok
			}
			if !allowed[r] {
				return nil, nil
			}
		}
		return r, nil
	}
	resp := &pb.HallBookingFetchResponse{List: make([]*entity.HallBooking, 0, len(list))}
	if h.Settings != nil {
		classes, err := h.Settings.ClassIntervals(ctx, msg)
		if err != nil {
			return nil, hallRPCError(err)
		}
		resp.Availability, err = h.Settings.Availability(ctx, msg, classes, visible)
		if err != nil {
			return nil, hallRPCError(err)
		}
		for _, c := range classes {
			if resp.Availability[c.HallId] != nil {
				resp.Classes = append(resp.Classes, c)
			}
		}
	}
	for _, item := range list {
		r, err := visible(item.HallID)
		if err != nil {
			return nil, err
		}
		if r == nil {
			continue
		}
		out := toProto(item)
		if approvedOnly {
			if r.HideTitle {
				out.Title = "Занято"
			}
			if r.HideReview {
				out.ReviewComment = ""
				out.ApplicantRole = ""
				out.ReviewedBy = ""
				out.ReviewedAt = nil
			}
		} else {
			out.CanCancel = storage.CanCancelHall(r, item, false, time.Now())
			out.ReasonRequired = r.ReasonRequired
		}
		resp.List = append(resp.List, out)
	}
	if !approvedOnly && h.Settings != nil {
		if err := h.Settings.AttachConflicts(ctx, resp.List); err != nil {
			return nil, hallRPCError(err)
		}
	}
	return connect.NewResponse(resp), nil
}

func (h *HallHandler) HallConflictResolve(ctx context.Context, req *connect.Request[pb.HallConflictResolveRequest]) (*connect.Response[pb.HallBookingStatusUpdateResponse], error) {
	if err := auth.RequireCan(ctx, auth.SectionHalls, auth.ActionPost); err != nil {
		return nil, err
	}
	user, ok := auth.UserFromContext(ctx)
	if !ok || user.UUID == "" {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("Необходим вход"))
	}
	m := req.Msg
	if h.Settings == nil || m.ConflictId <= 0 || m.BookingId <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("Укажите бронь и конфликт"))
	}
	if err := h.Settings.ResolveConflict(ctx, m.BookingId, m.ConflictId, user.UUID, m.CancelBooking, strings.TrimSpace(m.Reason)); err != nil {
		return nil, hallRPCError(err)
	}
	return connect.NewResponse(&pb.HallBookingStatusUpdateResponse{Success: true}), nil
}

func (h *HallHandler) HallBookingCreate(
	ctx context.Context,
	req *connect.Request[pb.HallBookingCreateRequest],
) (*connect.Response[pb.HallBookingCreateResponse], error) {
	params := models.HallBookingCreateParams{
		HallID:    req.Msg.GetHallId(),
		Date:      req.Msg.GetDate(),
		TimeStart: req.Msg.GetTimeStart(),
		TimeEnd:   req.Msg.GetTimeEnd(),
		Title:     req.Msg.GetTitle(), Equipment: req.Msg.GetEquipment(),
		Organizer: req.Msg.GetOrganizer(),
		Contact:   req.Msg.GetContact(),
	}
	if user, ok := auth.UserFromContext(ctx); ok {
		params.ApplicantRole = strings.Join(user.Roles, ", ")
		params.ApplicantID = user.UUID
	}

	id, err := h.service.HallBookingCreate(ctx, params)
	if err != nil {
		switch {
		case errors.Is(err, models.ErrHallBookingInvalid):
			return nil, connect.NewError(connect.CodeInvalidArgument, err)
		case errors.Is(err, models.ErrHallNotFound):
			return nil, connect.NewError(connect.CodeNotFound, err)
		case errors.Is(err, models.ErrHallBookingTaken):
			return nil, connect.NewError(connect.CodeAlreadyExists, err)
		default:
			return nil, hallRPCError(err)
		}
	}

	return connect.NewResponse(&pb.HallBookingCreateResponse{
		Success:       true,
		Message:       "hall booking created",
		HallBookingId: id,
	}), nil
}

func (h *HallHandler) HallBookingStatusUpdate(ctx context.Context, req *connect.Request[pb.HallBookingStatusUpdateRequest]) (*connect.Response[pb.HallBookingStatusUpdateResponse], error) {
	status := ""
	switch req.Msg.GetStatus() {
	case enum.HallBookingStatus_HALL_BOOKING_STATUS_APPROVED:
		status = "APPROVED"
	case enum.HallBookingStatus_HALL_BOOKING_STATUS_REJECTED:
		status = "REJECTED"
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("status must be APPROVED or REJECTED"))
	}
	if status == "REJECTED" && strings.TrimSpace(req.Msg.GetReviewComment()) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("укажите причину отказа"))
	}
	reviewer := ""
	if user, ok := auth.UserFromContext(ctx); ok {
		reviewer = user.Username
	}
	if err := h.service.HallBookingStatusUpdate(ctx, req.Msg.GetId(), status, req.Msg.GetReviewComment(), reviewer); err != nil {
		if errors.Is(err, models.ErrHallBookingInvalid) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, err)
		}
		if errors.Is(err, models.ErrHallBookingDecided) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, err)
		}
		if errors.Is(err, models.ErrHallBookingNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, err)
		}
		if errors.Is(err, models.ErrHallBookingTaken) {
			return nil, connect.NewError(connect.CodeAlreadyExists, err)
		}
		return nil, hallRPCError(err)
	}
	return connect.NewResponse(&pb.HallBookingStatusUpdateResponse{Success: true}), nil
}

func (h *HallHandler) HallBookingMineFetch(ctx context.Context, _ *connect.Request[pb.HallBookingMineFetchRequest]) (*connect.Response[pb.HallBookingFetchResponse], error) {
	user, ok := auth.UserFromContext(ctx)
	if !ok || user.UUID == "" {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("sign in to see your requests"))
	}
	list, err := h.service.HallBookingFetch(ctx, models.HallBookingFilter{ApplicantID: user.UUID})
	if err != nil {
		return nil, hallRPCError(err)
	}
	cfg, err := h.rules(ctx)
	if err != nil {
		return nil, err
	}
	response := &pb.HallBookingFetchResponse{List: make([]*entity.HallBooking, 0, len(list))}
	for _, item := range list {
		out := item.ToProto()
		r := storage.HallRulesFor(cfg, item.HallID)
		out.CanCancel = storage.CanCancelHall(r, item, true, time.Now())
		out.ReasonRequired = r.ReasonRequired
		response.List = append(response.List, out)
	}
	return connect.NewResponse(response), nil
}

func (h *HallHandler) HallBookingDelete(
	ctx context.Context,
	req *connect.Request[pb.HallBookingDeleteRequest],
) (*connect.Response[pb.HallBookingDeleteResponse], error) {
	if req.Msg.GetId() == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id is required"))
	}

	actor := ""
	if user, ok := auth.UserFromContext(ctx); ok {
		actor = user.UUID
	}
	if err := h.service.HallBookingDelete(ctx, req.Msg.GetId(), actor, strings.TrimSpace(req.Msg.GetReason())); err != nil {
		if errors.Is(err, models.ErrHallBookingNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, err)
		}
		return nil, hallRPCError(err)
	}

	return connect.NewResponse(&pb.HallBookingDeleteResponse{
		Success: true,
		Message: "hall booking cancelled",
	}), nil
}

func hallRPCError(err error) error {
	var rpc *connect.Error
	if errors.As(err, &rpc) {
		return rpc
	}
	return connect.NewError(connect.CodeInternal, errors.New("Не удалось выполнить операцию с бронированием"))
}
func (h *HallHandler) rules(ctx context.Context) (*pb.HallSettings, error) {
	if h.Settings == nil {
		return &pb.HallSettings{Defaults: &pb.HallRules{}}, nil
	}
	cfg, err := h.Settings.Settings(ctx)
	if err != nil {
		return nil, hallRPCError(err)
	}
	return cfg, nil
}
func (h *HallHandler) HallSettingsFetch(ctx context.Context, _ *connect.Request[pb.HallFetchRequest]) (*connect.Response[pb.HallSettings], error) {
	if err := auth.RequireRole(ctx, auth.RoleAdmin); err != nil {
		return nil, err
	}
	cfg, err := h.rules(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(cfg), nil
}
func (h *HallHandler) HallSettingsSave(ctx context.Context, req *connect.Request[pb.HallSettings]) (*connect.Response[pb.HallSettings], error) {
	if err := auth.RequireRole(ctx, auth.RoleAdmin); err != nil {
		return nil, err
	}
	if err := h.Settings.SaveSettings(ctx, req.Msg); err != nil {
		return nil, hallRPCError(err)
	}
	return connect.NewResponse(req.Msg), nil
}
func (h *HallHandler) HallOwnerCancel(ctx context.Context, req *connect.Request[pb.HallBookingDeleteRequest]) (*connect.Response[pb.HallBookingDeleteResponse], error) {
	u, ok := auth.UserFromContext(ctx)
	if !ok || u.UUID == "" {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("Войдите в личный кабинет"))
	}
	err := h.Settings.CancelHall(ctx, req.Msg.Id, u.UUID, strings.TrimSpace(req.Msg.Reason), true)
	if errors.Is(err, models.ErrHallBookingNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, err)
	}
	if err != nil {
		return nil, hallRPCError(err)
	}
	return connect.NewResponse(&pb.HallBookingDeleteResponse{Success: true}), nil
}
