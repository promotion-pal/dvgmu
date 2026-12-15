package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

// An assignment survives revocation. Check its own direction on every read and change.
const assignedExecutor = `(tasks.assignee_uuid = ? AND EXISTS (
 SELECT 1 FROM effective_direction_access executor
 WHERE executor.direction_id = tasks.direction_id
 AND executor.user_uuid = tasks.assignee_uuid AND executor.role = 'executor'
))`

type TaskAccess struct {
	CanExecute    bool
	CanViewQueues bool
}

func taskAccess(db *gorm.DB, actor string) (TaskAccess, error) {
	var rights TaskAccess
	err := db.Raw(`SELECT
 EXISTS (SELECT 1 FROM effective_direction_access WHERE user_uuid = ? AND role = ?) AS can_execute,
 EXISTS (SELECT 1 FROM effective_queue_view_access WHERE user_uuid = ?) AS can_view_queues`,
		actor, models.DirectionExecutor, actor).Scan(&rights).Error
	return rights, err
}

func (s *TaskStorage) Access(ctx context.Context, actor string) (TaskAccess, error) {
	return taskAccess(s.db.WithContext(ctx), actor)
}
