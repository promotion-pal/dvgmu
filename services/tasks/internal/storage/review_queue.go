package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrReviewQueueInactive = errors.New("review queue must be active")

// Absence is distinct from a database error. Registration must reject an unresolved destination.
func activeReviewQueue(tx *gorm.DB, directionID int64) (*string, error) {
	var queue models.Queue
	err := tx.Table("queues AS q").Select("q.code").
		Joins("JOIN directions AS r ON r.review_queue_code = q.code AND q.direction_id=r.id").
		Where("r.id = ? AND r.active AND q.active", directionID).
		Clauses(clause.Locking{Strength: "SHARE"}).
		Take(&queue).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &queue.Code, nil
}

// RecoverReviewTask never accepts an arbitrary destination or changes existing assignments.
// Both normal dispatch permissions and the administrator check in the RPC are required.
func (s *QueueStorage) RecoverReviewTask(ctx context.Context, actor, number, expected string, directionID int64) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		code, err := activeReviewQueue(tx, directionID)
		if err != nil {
			return err
		}
		if code == nil || *code != expected {
			return ErrReviewQueueInactive
		}
		var task models.Task
		err = tx.Raw(`SELECT t.id FROM tasks t JOIN services s ON s.id=t.service_id AND s.direction_id=t.direction_id
          WHERE t.direction_id=? AND t.number=? AND t.queue_id IS NULL AND t.completed_at IS NULL AND t.assignee_uuid IS NULL
          AND NOT t.confidential AND NOT s.confidential AND NOT s.required_route
          AND NOT EXISTS (SELECT 1 FROM task_workflows w WHERE w.task_id=t.id)
          AND EXISTS (SELECT 1 FROM effective_queue_view_access q WHERE q.queue_code=? AND q.user_uuid=?)
          AND EXISTS (SELECT 1 FROM effective_direction_access d WHERE d.direction_id=t.direction_id AND d.role='assigner' AND d.user_uuid=?)
          FOR UPDATE OF t FOR SHARE OF s`, directionID, number, *code, actor, actor).Scan(&task).Error
		if err != nil {
			return err
		}
		if task.ID == 0 {
			return gorm.ErrRecordNotFound
		}
		if err := tx.Model(&task).Updates(map[string]any{"queue_id": *code, "version": gorm.Expr("version + 1"), "updated_at": gorm.Expr("now()")}).Error; err != nil {
			return err
		}
		return tx.Exec(`INSERT INTO task_events(task_id,kind,actor_id,internal,data,created_at)
          VALUES (?,'routing_decided',?,true,jsonb_build_object('queue_id',?::text,'reason','manual_recovery'),now())`, task.ID, actor, *code).Error
	})
}
