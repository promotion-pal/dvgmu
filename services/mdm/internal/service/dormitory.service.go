package service

import (
	"context"

	"dvgmu/mdm/internal/domain/models"
	"dvgmu/mdm/internal/utils"
	enum "fesmu/contract/mdm/enum"
)

type DormitoryRepository interface {
	FetchByUserID(context.Context, int64) (*models.Dormitory, error)
	FetchByUserIDs(context.Context, []int64) ([]models.Dormitory, error)
	Upsert(context.Context, *models.Dormitory) error
	DeleteByUserID(context.Context, int64) error
}

type DormitoryService struct{ repository DormitoryRepository }

func NewDormitoryService(repository DormitoryRepository) *DormitoryService {
	return &DormitoryService{repository: repository}
}

func (s *DormitoryService) FetchByUserID(ctx context.Context, userID int64) (*models.Dormitory, error) {
	if userID <= 0 {
		return nil, utils.ErrUserNotFound
	}
	return s.repository.FetchByUserID(ctx, userID)
}

func (s *DormitoryService) FetchByUserIDs(ctx context.Context, userIDs []int64) ([]models.Dormitory, error) {
	return s.repository.FetchByUserIDs(ctx, userIDs)
}

func (s *DormitoryService) Upsert(ctx context.Context, userID int64, building enum.UserDormitoryBuilding, room string, isResident bool) (*models.Dormitory, error) {
	if userID <= 0 {
		return nil, utils.ErrUserNotFound
	}
	if !isResident {
		if err := s.repository.DeleteByUserID(ctx, userID); err != nil {
			return nil, err
		}
		return nil, nil
	}
	profile, err := models.NewDormitory(userID, building, room)
	if err != nil {
		return nil, err
	}
	if err := s.repository.Upsert(ctx, profile); err != nil {
		return nil, err
	}
	return s.repository.FetchByUserID(ctx, userID)
}
