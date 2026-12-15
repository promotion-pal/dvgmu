package identity

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	mdm "fesmu/contract/mdm/service"
)

type key struct{}

func With(ctx context.Context, r *mdm.UserFetchByUUIDResponse) context.Context {
	return context.WithValue(ctx, key{}, r)
}

func Profile(ctx context.Context) *mdm.UserFetchByUUIDResponse {
	p, _ := ctx.Value(key{}).(*mdm.UserFetchByUUIDResponse)
	return p
}

func ID(ctx context.Context) (int64, error) {
	p := Profile(ctx)
	u, ok := auth.UserFromContext(ctx)
	if !ok || u.UUID == "" || p.GetUser().GetUuid() != u.UUID || p.GetUser().GetId() <= 0 {
		return 0, connect.NewError(connect.CodeUnauthenticated, errors.New("нет профиля MDM"))
	}
	return p.User.Id, nil
}
