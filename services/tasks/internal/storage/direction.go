package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type DirectionStorage struct {
	db *gorm.DB
}

func NewDirectionStorage(db *gorm.DB) *DirectionStorage {
	return &DirectionStorage{db: db}
}

func (s *DirectionStorage) Create(ctx context.Context, direction *models.Direction) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if direction.ReviewQueueCode != nil {
			if err := checkReserve(tx, *direction.ReviewQueueCode); err != nil {
				return err
			}
		}
		return tx.Create(direction).Error
	})
}
func checkReserve(tx *gorm.DB, code string) error {
	active, err := lockRouteQueues(tx, []string{code})
	if err != nil {
		return err
	}
	if !active[code] {
		return ErrReviewQueueInactive
	}
	return nil
}

func (s *DirectionStorage) Get(ctx context.Context, id int64) (models.Direction, error) {
	var direction models.Direction
	err := s.db.WithContext(ctx).First(&direction, id).Error
	return direction, err
}

func (s *DirectionStorage) List(ctx context.Context, afterID int64, limit int) ([]models.Direction, error) {
	var directions []models.Direction
	err := s.db.WithContext(ctx).Where("id > ?", afterID).
		Order("id ASC").Limit(limit).Find(&directions).Error
	return directions, err
}

func (s *DirectionStorage) Update(ctx context.Context, id int64, changes map[string]any) (models.Direction, error) {
	var direction models.Direction
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if code, ok := changes["review_queue_code"].(string); ok {
			if err := checkReserve(tx, code); err != nil {
				return err
			}
		}
		result := tx.Model(&direction).Clauses(clause.Returning{}).Where("id = ?", id).Updates(changes)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
	return direction, err
}

func (s *DirectionStorage) Delete(ctx context.Context, id int64) (models.Direction, error) {
	var direction models.Direction
	result := s.db.WithContext(ctx).Clauses(clause.Returning{}).Delete(&direction, id)
	if result.Error != nil {
		return direction, result.Error
	}
	if result.RowsAffected == 0 {
		return direction, gorm.ErrRecordNotFound
	}
	return direction, nil
}

func (s *DirectionStorage) GrantAccess(ctx context.Context, grant models.DirectionAccess) error {
	return s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&grant).Error
}

func (s *DirectionStorage) ListAccess(ctx context.Context, directionID int64, role models.DirectionAccessRole, after string, limit int) ([]string, error) {
	var users []string
	query := s.db.WithContext(ctx).Model(&models.DirectionAccess{}).
		Where("direction_id = ? AND role = ?", directionID, role).
		Where("expires_at IS NULL OR expires_at > now()")
	if after != "" {
		query = query.Where("user_uuid > ?", after)
	}
	err := query.Order("user_uuid ASC").Limit(limit).Pluck("user_uuid", &users).Error
	return users, err
}

func (s *DirectionStorage) RevokeAccess(ctx context.Context, grant models.DirectionAccess) error {
	return s.db.WithContext(ctx).Delete(&grant).Error
}
