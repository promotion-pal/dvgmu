package grpc

import (
	"context"
	"errors"
	"net/http"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	pb "fesmu/contract/mdm/service"
)

func (h *UserHandler) permissionAdmin(ctx context.Context, headers http.Header) (string, error) {
	if h.internalToken == "" {
		return "", connect.NewError(connect.CodeUnavailable, errors.New("permission exceptions unavailable"))
	}
	if !authorizedInternal(headers.Get("Authorization"), h.internalToken) {
		return "", errPermissionDenied
	}
	actor, err := h.service.PermissionAdmin(ctx, headers.Get("X-MDM-Admin-UUID"))
	if errors.Is(err, service.ErrPermissionAdmin) {
		return "", connect.NewError(connect.CodePermissionDenied, err)
	}
	if err != nil {
		return "", connect.NewError(connect.CodeInternal, err)
	}
	return actor, nil
}

func exceptionProto(grant models.UserPermission) *pb.UserPermissionException {
	item := &pb.UserPermissionException{
		Id: grant.PermissionID, UserId: grant.UserID,
		Permission: grant.Permission, Reason: grant.Reason, CreatedAt: timestamppb.New(grant.CreatedAt),
	}
	if grant.GrantedBy != nil {
		item.GrantedBy = *grant.GrantedBy
	}
	if grant.ExpiresAt != nil {
		item.ExpiresAt = timestamppb.New(*grant.ExpiresAt)
	}
	return item
}

func (h *UserHandler) UserPermissionExceptionsFetch(
	ctx context.Context, req *connect.Request[pb.UserPermissionExceptionsFetchRequest],
) (*connect.Response[pb.UserPermissionExceptionsFetchResponse], error) {
	if _, err := h.permissionAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	grants, err := h.service.UserPermissionExceptionsFetch(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	resp := &pb.UserPermissionExceptionsFetchResponse{}
	for _, grant := range grants {
		resp.Exceptions = append(resp.Exceptions, exceptionProto(grant))
	}
	return connect.NewResponse(resp), nil
}

func (h *UserHandler) UserPermissionExceptionSave(
	ctx context.Context, req *connect.Request[pb.UserPermissionExceptionSaveRequest],
) (*connect.Response[pb.UserPermissionExceptionSaveResponse], error) {
	actor, err := h.permissionAdmin(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.UserId <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("user_id is required"))
	}
	grant := models.UserPermission{
		UserID: req.Msg.UserId, Permission: req.Msg.Permission, Reason: req.Msg.Reason, GrantedBy: &actor,
	}
	if ts := req.Msg.ExpiresAt; ts != nil {
		if err := ts.CheckValid(); err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, err)
		}
		expires := ts.AsTime()
		grant.ExpiresAt = &expires
	}
	if err := h.service.UserPermissionExceptionSave(ctx, &grant); err != nil {
		switch {
		case errors.Is(err, models.ErrInvalidPermission), errors.Is(err, service.ErrPermissionReason), errors.Is(err, service.ErrPermissionExpiry):
			return nil, connect.NewError(connect.CodeInvalidArgument, err)
		case errors.Is(err, models.ErrUserNotFound):
			return nil, connect.NewError(connect.CodeNotFound, err)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&pb.UserPermissionExceptionSaveResponse{Exception: exceptionProto(grant)}), nil
}

func (h *UserHandler) UserPermissionExceptionDelete(
	ctx context.Context, req *connect.Request[pb.UserPermissionExceptionDeleteRequest],
) (*connect.Response[pb.UserPermissionExceptionDeleteResponse], error) {
	actor, err := h.permissionAdmin(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.Id <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id is required"))
	}
	if err := h.service.UserPermissionExceptionDelete(ctx, req.Msg.Id, actor); err != nil {
		if errors.Is(err, models.ErrPermissionExceptionNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, err)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&pb.UserPermissionExceptionDeleteResponse{}), nil
}
