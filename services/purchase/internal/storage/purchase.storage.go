package storage

import (
	"context"
	"fmt"

	"dvgmu/purchase/internal/domain/models"
	"gorm.io/gorm"
)

type PurchaseStorage struct {
	db *gorm.DB
}

func NewPurchaseStorage(db *gorm.DB) *PurchaseStorage {
	return &PurchaseStorage{db: db}
}

func (s *PurchaseStorage) Create(ctx context.Context, purchase *models.Purchase) error {
	if err := s.db.WithContext(ctx).Create(purchase).Error; err != nil {
		return fmt.Errorf("create purchase: %w", err)
	}
	return nil
}

func (s *PurchaseStorage) Fetch(ctx context.Context, userID int64) ([]models.Purchase, error) {
	var purchases []models.Purchase
	if err := s.db.WithContext(ctx).Where("user_id = ?", userID).Order("id DESC").Find(&purchases).Error; err != nil {
		return nil, fmt.Errorf("list purchases: %w", err)
	}
	return purchases, nil
}
