package app

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

// Only reconcile after a complete MDM refresh. Expired cache entries alone
// must never cause a permanent change of executor.
func (g *groupAccess) reconcile(ctx context.Context) error {
	if g.active == nil {
		return nil
	}
	for i := 0; i < 100; i++ {
		err := g.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var task models.Task
			err := tx.Raw(`SELECT t.id,COALESCE(t.stage_direction_id,t.direction_id) AS direction_id,t.assignee_uuid,t.version FROM tasks t
 WHERE t.completed_at IS NULL AND t.result_submitted_at IS NULL
 AND t.assignee_uuid IS NOT NULL AND t.direction_id IS NOT NULL AND t.queue_id IS NOT NULL
 AND NOT EXISTS (SELECT FROM effective_direction_access a WHERE a.direction_id=COALESCE(t.stage_direction_id,t.direction_id)
 AND a.role='executor' AND a.user_uuid=t.assignee_uuid AND task_stage_allows(t.id,a.user_uuid))
 ORDER BY t.id LIMIT 1 FOR UPDATE OF t SKIP LOCKED`).Scan(&task).Error
			if err != nil {
				return err
			}
			if task.ID == 0 {
				return gorm.ErrRecordNotFound
			}
			var candidates []string
			err = tx.Raw(`SELECT a.user_uuid FROM effective_direction_access a
 LEFT JOIN tasks t ON t.assignee_uuid=a.user_uuid AND t.completed_at IS NULL
 WHERE a.direction_id=? AND a.role='executor' AND task_stage_allows(?,a.user_uuid)
 GROUP BY a.user_uuid ORDER BY count(t.id),a.user_uuid`, *task.DirectionID, task.ID).Scan(&candidates).Error
			if err != nil {
				return err
			}
			var next *string
			for _, id := range candidates {
				err := g.active(ctx, id)
				if err == nil {
					next = &id
					break
				}
				if connect.CodeOf(err) != connect.CodeNotFound {
					return err
				}
			}
			now := time.Now().UTC()
			res := tx.Exec(`UPDATE tasks SET assignee_uuid=?,version=version+1,updated_at=?
 WHERE id=? AND version=? AND NOT EXISTS (SELECT FROM effective_direction_access a
 WHERE a.direction_id=tasks.direction_id AND a.user_uuid=tasks.assignee_uuid AND a.role='executor' AND task_stage_allows(tasks.id,a.user_uuid))
 AND NOT EXISTS (SELECT FROM task_group_grants g WHERE g.role='executor' AND g.scope=tasks.direction_id::text
 AND (g.expires_at IS NULL OR g.expires_at>now()) AND NOT EXISTS
 (SELECT FROM task_group_sync s WHERE s.group_id=g.group_id AND s.valid_until>now()))
 AND (?::uuid IS NULL OR EXISTS (SELECT FROM effective_direction_access a WHERE a.direction_id=tasks.direction_id AND a.user_uuid=? AND a.role='executor' AND task_stage_allows(tasks.id,a.user_uuid)))`, next, now, task.ID, task.Version, next, next)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return gorm.ErrRecordNotFound
			}
			kind := "reassigned"
			if next == nil {
				kind = "unassigned"
			}
			data, err := json.Marshal(map[string]any{"previous_assignee_uuid": task.AssigneeUUID, "assignee_uuid": next, "reason": "Отозвано право исполнителя направления"})
			if err != nil {
				return err
			}
			return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: kind, Data: string(data), CreatedAt: now, Internal: true}).Error
		})
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
	}
	return nil
}
