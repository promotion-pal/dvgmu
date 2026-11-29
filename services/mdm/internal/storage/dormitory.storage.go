package storage

import (
	"context"
	"fmt"

	"dvgmu/mdm/internal/domain/models"
	"gorm.io/gorm"
)

type DormitoryStorage struct{ db *gorm.DB }

func NewDormitoryStorage(db *gorm.DB) *DormitoryStorage { return &DormitoryStorage{db: db} }

func (s *DormitoryStorage) FetchByUserID(ctx context.Context, userID int64) (*models.Dormitory, error) {
	var profile models.Dormitory
	err := s.db.WithContext(ctx).Where("user_id = ?", userID).First(&profile).Error
	if err == nil {
		return &profile, nil
	}
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	return nil, fmt.Errorf("fetch dormitory profile for user %d: %w", userID, err)
}

func (s *DormitoryStorage) FetchByUserIDs(ctx context.Context, userIDs []int64) ([]models.Dormitory, error) {
	if len(userIDs) == 0 {
		return []models.Dormitory{}, nil
	}
	var profiles []models.Dormitory
	if err := s.db.WithContext(ctx).Where("user_id IN ?", userIDs).Order("user_id").Find(&profiles).Error; err != nil {
		return nil, fmt.Errorf("fetch dormitory profiles by user IDs: %w", err)
	}
	return profiles, nil
}

func (s *DormitoryStorage) Upsert(ctx context.Context, profile *models.Dormitory) error {
	db := s.db.WithContext(ctx)
	var existing models.Dormitory
	err := db.Where("user_id = ?", profile.UserID).First(&existing).Error
	if err == gorm.ErrRecordNotFound {
		if err := db.Create(profile).Error; err != nil {
			return fmt.Errorf("create dormitory profile: %w", err)
		}
		return nil
	}
	if err != nil {
		return fmt.Errorf("find dormitory profile for user %d: %w", profile.UserID, err)
	}
	if err := db.Model(&existing).Updates(map[string]any{"building": profile.Building, "room": profile.Room, "updated_at": profile.UpdatedAt}).Error; err != nil {
		return fmt.Errorf("update dormitory profile for user %d: %w", profile.UserID, err)
	}
	return nil
}

func (s *DormitoryStorage) DeleteByUserID(ctx context.Context, userID int64) error {
	if err := s.db.WithContext(ctx).Where("user_id = ?", userID).Delete(&models.Dormitory{}).Error; err != nil {
		return fmt.Errorf("delete dormitory profile for user %d: %w", userID, err)
	}
	return nil
}
