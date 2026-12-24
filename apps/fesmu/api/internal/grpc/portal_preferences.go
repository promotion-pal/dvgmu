package grpc

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	pb "fesmu/contract/fesmu/service/v1"
)

func portalURLs(list *pb.PortalLinks, limit int) ([]string, error) {
	if list == nil {
		return nil, nil
	}
	if len(list.Urls) > limit {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("too many links"))
	}
	urls := make([]string, 0, len(list.Urls))
	seen := make(map[string]bool)
	for _, url := range list.Urls {
		if seen[url] || len(url) > 512 || !strings.HasPrefix(url, "/lk/") || strings.ContainsAny(url, "\x00\r\n\\") {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid portal link"))
		}
		seen[url] = true
		urls = append(urls, url)
	}
	return urls, nil
}

func (h *UserHandler) PortalPreferences(ctx context.Context, req *connect.Request[pb.PortalPreferencesRequest]) (*connect.Response[pb.PortalPreferencesResponse], error) {
	login, ok := auth.UserFromContext(ctx)
	if !ok || login.UUID == "" {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("not signed in"))
	}
	msg := req.Msg
	allowed := msg.Role == 0
	for _, name := range login.Roles {
		if role, known := roleByName[name]; known {
			allowed = role == msg.Role
			if allowed {
				break
			}
		}
	}
	if !allowed || login.UUID != msg.ExpectedUuid {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("account or role changed"))
	}
	favorites, err := portalURLs(msg.Favorites, 200)
	if err != nil {
		return nil, err
	}
	actions, err := portalURLs(msg.QuickActions, 3)
	if err != nil {
		return nil, err
	}
	saved, err := h.preferences.Sync(ctx, models.PortalPreference{
		UserUUID: login.UUID, Role: int32(msg.Role),
		Favorites: favorites, QuickActions: actions,
	}, msg.InitializeOnly)
	if err != nil {
		h.log.Error("portal preferences unavailable", "error", err)
		return nil, connect.NewError(connect.CodeInternal, errors.New("cannot load portal preferences"))
	}
	result := &pb.PortalPreferencesResponse{}
	if saved.Favorites != nil {
		result.Favorites = &pb.PortalLinks{Urls: saved.Favorites}
	}
	if saved.QuickActions != nil {
		result.QuickActions = &pb.PortalLinks{Urls: saved.QuickActions}
	}
	return connect.NewResponse(result), nil
}
