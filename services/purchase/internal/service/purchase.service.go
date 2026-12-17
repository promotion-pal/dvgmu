package service

import (
	"context"
	"strings"

	"dvgmu/purchase/internal/domain/models"
	"dvgmu/purchase/internal/storage"
	"dvgmu/purchase/internal/utils"
	enum "fesmu/contract/mdm/enum"
)

type PermissionChecker interface {
	MDMCheckPermission(context.Context, int64, enum.UserPermission) error
}

type PurchaseService struct {
	storage     *storage.PurchaseStorage
	permissions PermissionChecker
}

func NewPurchaseService(storage *storage.PurchaseStorage, permissions PermissionChecker) *PurchaseService {
	return &PurchaseService{storage: storage, permissions: permissions}
}

func (s *PurchaseService) Create(ctx context.Context, userID int64, title string) (*models.Purchase, error) {
	if err := s.permissions.MDMCheckPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_PURCHASE_CREATE); err != nil {
		return nil, err
	}
	title = strings.TrimSpace(title)
	if title == "" {
		return nil, utils.ErrTitleRequired
	}
	purchase := &models.Purchase{UserID: userID, Title: title}
	if err := s.storage.Create(ctx, purchase); err != nil {
		return nil, err
	}
	return purchase, nil
}

func (s *PurchaseService) Fetch(ctx context.Context, userID int64) ([]models.Purchase, error) {
	if err := s.permissions.MDMCheckPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_PURCHASE_READ); err != nil {
		return nil, err
	}
	return s.storage.Fetch(ctx, userID)
}
