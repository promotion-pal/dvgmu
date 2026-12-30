package inventory

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"

	"connectrpc.com/connect"
	api "fesmu/contract/fesmu/service/v1/servicev1connect"
)

func Authenticate(readToken, writeToken string) connect.UnaryInterceptorFunc {
	matches := func(header, token string) bool {
		actual, wanted := sha256.Sum256([]byte(header)), sha256.Sum256([]byte("Bearer "+token))
		return token != "" && subtle.ConstantTimeCompare(actual[:], wanted[:]) == 1
	}
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			header := req.Header().Get("Authorization")
			if matches(header, writeToken) {
				return next(ctx, req)
			}
			if !matches(header, readToken) {
				return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется служебный доступ"))
			}
			switch req.Spec().Procedure {
			case api.InventoryServiceInventoryFetchProcedure, api.InventoryServiceInventoryRoomFetchProcedure,
				api.InventoryServiceInventoryEmployeeSearchProcedure, api.InventoryServiceInventoryByIDProcedure:
				return next(ctx, req)
			default:
				return nil, connect.NewError(connect.CodePermissionDenied, errors.New("требуется право изменения инвентаря"))
			}
		}
	}
}
