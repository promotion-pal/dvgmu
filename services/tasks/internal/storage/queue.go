package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type QueueStorage struct {
	db *gorm.DB
}

func NewQueueStorage(db *gorm.DB) *QueueStorage {
	return &QueueStorage{db: db}
}

func (s *QueueStorage) Create(ctx context.Context, queue *models.Queue) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if queue.DirectionID == nil {
			return ErrQueueDirection
		}
		if err := activeOwner(tx, *queue.DirectionID); err != nil {
			return err
		}
		return tx.Create(queue).Error
	})
}

func (s *QueueStorage) Get(ctx context.Context, code string) (models.Queue, error) {
	var queue models.Queue
	err := s.db.WithContext(ctx).Take(&queue, "code = ?", code).Error
	return queue, err
}

func (s *QueueStorage) List(ctx context.Context, afterCode string, active *bool, limit int) ([]models.Queue, error) {
	return listQueues(s.db.WithContext(ctx).Model(&models.Queue{}), afterCode, active, limit)
}

func (s *QueueStorage) ListMine(ctx context.Context, viewerID, afterCode string, active *bool, limit int) ([]models.Queue, error) {
	access, err := taskAccess(s.db.WithContext(ctx), viewerID)
	if err != nil {
		return nil, err
	}
	if !access.CanViewQueues {
		return nil, ErrQueueViewAccessDenied
	}
	query := s.db.WithContext(ctx).Model(&models.Queue{}).
		Joins("JOIN effective_queue_view_access ON effective_queue_view_access.queue_code = queues.code").
		Where("effective_queue_view_access.user_uuid = ?", viewerID)
	return listQueues(query, afterCode, active, limit)
}

func listQueues(query *gorm.DB, afterCode string, active *bool, limit int) ([]models.Queue, error) {
	var queues []models.Queue
	query = query.Where("queues.code > ?", afterCode)
	if active != nil {
		query = query.Where("queues.active = ?", *active)
	}
	err := query.Order("queues.code ASC").Limit(limit).Find(&queues).Error
	return queues, err
}

func (s *QueueStorage) Update(ctx context.Context, code string, changes map[string]any) (models.Queue, error) {
	var queue models.Queue
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if id, ok := changes["direction_id"].(int64); ok {
			if err := activeOwner(tx, id); err != nil {
				return err
			}
			var old models.Queue
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("code=?", code).Take(&old).Error; err != nil {
				return err
			}
			if old.DirectionID != nil && *old.DirectionID != id {
				return ErrQueueDirection
			}
		}
		result := tx.Model(&queue).Clauses(clause.Returning{}).
			Where("code = ?", code).Updates(changes)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
	return queue, err
}

func (s *QueueStorage) GrantAccess(ctx context.Context, permission models.QueuePermission, code, userUUID string) error {
	grant := models.QueueViewAccess{QueueCode: code, UserUUID: userUUID}
	return s.db.WithContext(ctx).Table(string(permission)).Clauses(clause.OnConflict{DoNothing: true}).Create(&grant).Error
}

func (s *QueueStorage) ListAccess(ctx context.Context, permission models.QueuePermission, code, afterUserUUID string, limit int) ([]string, error) {
	userUUIDs := make([]string, 0, limit)
	query := s.db.WithContext(ctx).Table(string(permission)).Where("queue_code = ?", code)
	if permission == models.QueueViewPermission {
		query = query.Where("expires_at IS NULL OR expires_at > now()")
	}
	if afterUserUUID != "" {
		query = query.Where("user_uuid > ?", afterUserUUID)
	}
	err := query.Order("user_uuid ASC").Limit(limit).Pluck("user_uuid", &userUUIDs).Error
	return userUUIDs, err
}

func (s *QueueStorage) RevokeAccess(ctx context.Context, permission models.QueuePermission, code, userUUID string) error {
	return s.db.WithContext(ctx).Table(string(permission)).Delete(&models.QueueViewAccess{}, "queue_code = ? AND user_uuid = ?", code, userUUID).Error
}

var ErrQueueDirection = errors.New("Выберите активное направление. У назначенной очереди менять направление нельзя.")

func activeOwner(tx *gorm.DB, id int64) error {
	var d models.Direction
	err := tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).Where("id=? AND active", id).Take(&d).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrQueueDirection
	}
	return err
}

func lockRouteQueues(tx *gorm.DB, codes []string, directionID int64) (map[string]bool, error) {
	var queues []models.Queue
	query := tx.Model(&models.Queue{}).Where("direction_id IN (SELECT id FROM directions WHERE active)")
	if directionID != 0 {
		query = query.Where("direction_id=?", directionID)
	}
	err := query.Select("code", "active").Clauses(clause.Locking{Strength: "SHARE"}).
		Where("code IN ?", codes).Order("code ASC").Find(&queues).Error
	if err != nil {
		return nil, err
	}
	active := make(map[string]bool, len(queues))
	for _, queue := range queues {
		active[queue.Code] = queue.Active
	}
	return active, nil
}
