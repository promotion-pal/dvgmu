package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ConfirmCertificatePickup accepts a receipt only for the matching portal order.
// A clerk may have printed the certificate before anyone started the queue task.
func (s *TaskStorage) ConfirmCertificatePickup(ctx context.Context, uuid, author string, orderID int64) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("uuid=? AND author_id=?", uuid, author).
			Where("id IN (SELECT task_id FROM task_registration_keys WHERE author_id=? AND key=?)", author, fmt.Sprintf("fesmu-certificate:%d", orderID)).
			Where("service_id IN (SELECT service_id FROM certificate_services)").
			Take(&task).Error; err != nil {
			return err
		}
		if task.CompletedAt != nil {
			return nil
		}
		var done int64
		if err := tx.Table("statuses").Select("id").Where("code='certificate-done' AND terminal").Take(&done).Error; err != nil {
			return err
		}
		data, err := json.Marshal(map[string]any{"from_status_id": task.StatusID, "to_status_id": done, "certificate_order_id": orderID})
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		res := tx.Model(&task).Where(noTaskWorkflow).Where(noPendingResultReview).
			Where("status_id IN (SELECT id FROM statuses WHERE code IN ('certificate-new','certificate-processing'))").
			Updates(map[string]any{"status_id": done, "version": task.Version + 1, "updated_at": now,
				"first_response_at": gorm.Expr("COALESCE(first_response_at, ?)", now),
				"result":            "Студент подтвердил получение бумажной справки.", "result_submitted_at": now, "completed_at": now})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrTaskCompleteUnavailable
		}
		return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: "completed", ActorID: &author, Data: string(data), CreatedAt: now}).Error
	})
}
