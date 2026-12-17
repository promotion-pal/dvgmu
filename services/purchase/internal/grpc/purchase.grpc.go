package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strconv"

	"connectrpc.com/connect"
	"dvgmu/purchase/internal/domain/models"
	"dvgmu/purchase/internal/service"
	"dvgmu/purchase/internal/utils"
	entity "fesmu/contract/purchase/entity"
	servicepb "fesmu/contract/purchase/service"
)

type PurchaseController struct {
	service      *service.PurchaseService
	sharedSecret string
}

func NewPurchaseController(purchaseService *service.PurchaseService, sharedSecret string) *PurchaseController {
	return &PurchaseController{service: purchaseService, sharedSecret: sharedSecret}
}

func (c *PurchaseController) CreatePurchase(ctx context.Context, req *connect.Request[servicepb.CreatePurchaseRequest]) (*connect.Response[servicepb.CreatePurchaseResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	purchase, err := c.service.Create(ctx, userID, req.Msg.GetTitle())
	if err != nil {
		return nil, purchaseError(err)
	}
	return connect.NewResponse(&servicepb.CreatePurchaseResponse{Purchase: toProtoPurchase(purchase)}), nil
}

func (c *PurchaseController) ListPurchases(ctx context.Context, req *connect.Request[servicepb.ListPurchasesRequest]) (*connect.Response[servicepb.ListPurchasesResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	purchases, err := c.service.Fetch(ctx, userID)
	if err != nil {
		return nil, purchaseError(err)
	}
	response := &servicepb.ListPurchasesResponse{Purchases: make([]*entity.Purchase, 0, len(purchases))}
	for i := range purchases {
		response.Purchases = append(response.Purchases, toProtoPurchase(&purchases[i]))
	}
	return connect.NewResponse(response), nil
}

func (c *PurchaseController) authenticatedUserID(header http.Header) (int64, error) {
	if c.sharedSecret == "" || subtle.ConstantTimeCompare([]byte(header.Get("X-Gateway-Secret")), []byte(c.sharedSecret)) != 1 {
		return 0, connect.NewError(connect.CodeUnauthenticated, utils.ErrGatewayIdentityRequired)
	}
	userID, err := strconv.ParseInt(header.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || userID <= 0 {
		return 0, connect.NewError(connect.CodeUnauthenticated, utils.ErrUserIDRequired)
	}
	return userID, nil
}

func purchaseError(err error) error {
	switch {
	case errors.Is(err, utils.ErrPermissionDenied):
		return connect.NewError(connect.CodePermissionDenied, err)
	case errors.Is(err, utils.ErrUserIDRequired), errors.Is(err, utils.ErrTitleRequired):
		return connect.NewError(connect.CodeInvalidArgument, err)
	default:
		return connect.NewError(connect.CodeInternal, err)
	}
}

func toProtoPurchase(purchase *models.Purchase) *entity.Purchase {
	return &entity.Purchase{Id: purchase.ID, Title: purchase.Title, CreatedAt: purchase.CreatedAt.Unix()}
}
