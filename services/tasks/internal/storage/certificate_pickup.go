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

// CertificateProgress keeps the order timestamps when delivery to Tasks is delayed.
// A receipt includes the preparation time when available.
type CertificateProgress struct {
	TaskUUID, Author, PickupActor, CancelReason string
	ID                                          int64
	ReadyAt, IssuedAt, RefusedAt                *time.Time
}

func (s *TaskStorage) ApplyCertificateProgress(ctx context.Context, event CertificateProgress) error {
	if event.ReadyAt == nil && event.IssuedAt == nil && event.RefusedAt == nil {
		return ErrTaskCompleteUnavailable
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("uuid=? AND author_id=?", event.TaskUUID, event.Author).
			Where("id IN (SELECT task_id FROM task_registration_keys WHERE author_id=? AND key=?)", event.Author, fmt.Sprintf("fesmu-certificate:%d", event.ID)).
			Where("service_id IN (SELECT service_id FROM certificate_services)").
			Take(&task).Error; err != nil {
			return err
		}
		if task.CompletedAt != nil {
			return nil
		}
		if event.RefusedAt != nil {
			return refuseCertificate(tx, &task, event)
		}
		ready := task.CertificateReadyAt
		if ready == nil {
			ready = event.ReadyAt
		}
		if ready == nil {
			ready = event.IssuedAt // direct issuance at the desk
		}
		if task.CertificateReadyAt != nil && event.IssuedAt == nil {
			return nil
		}
		changes := map[string]any{
			"certificate_ready_at": ready, "updated_at": time.Now().UTC(), "version": task.Version + 1,
			"first_response_at": gorm.Expr("LEAST(first_response_at, ?)", *ready),
		}
		code, kind := "certificate-ready", "certificate_ready"
		if event.IssuedAt != nil {
			code, kind = "certificate-done", "completed"
		}
		var statusID int64
		if err := tx.Table("statuses").Select("id").Where("code=? AND terminal=?", code, event.IssuedAt != nil).Take(&statusID).Error; err != nil {
			return err
		}
		data, err := json.Marshal(map[string]any{"from_status_id": task.StatusID, "to_status_id": statusID, "certificate_order_id": event.ID})
		if err != nil {
			return err
		}
		changes["status_id"] = statusID
		history := models.TaskEvent{TaskID: task.ID, Kind: kind, Data: string(data), CreatedAt: *ready}
		if event.IssuedAt != nil {
			changes["result"] = "Получение бумажной справки подтверждено."
			changes["result_submitted_at"] = ready
			changes["completed_at"] = event.IssuedAt
			history.ActorID = &event.PickupActor
			history.CreatedAt = *event.IssuedAt
		}
		res := tx.Model(&task).Where(noTaskWorkflow).Where(noPendingResultReview).
			Where(`(status_id IN (SELECT id FROM statuses WHERE code IN ('certificate-new','certificate-processing','certificate-ready'))
 OR status_id IN (SELECT initial_status_id FROM service_settings WHERE service_id=?
 UNION SELECT to_status_id FROM service_start_transitions WHERE service_id=?))`, task.ServiceID, task.ServiceID).
			Updates(changes)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrTaskCompleteUnavailable
		}
		return tx.Create(&history).Error
	})
}

func refuseCertificate(tx *gorm.DB, task *models.Task, event CertificateProgress) error {
	var statusID int64
	if err := tx.Table("statuses").Select("id").Where("code=? AND terminal", "certificate-refused").Take(&statusID).Error; err != nil {
		return err
	}
	data, err := json.Marshal(map[string]any{
		"from_status_id": task.StatusID, "to_status_id": statusID, "certificate_order_id": event.ID,
	})
	if err != nil {
		return err
	}
	if err := tx.Model(task).Updates(map[string]any{
		"status_id": statusID, "result": event.CancelReason, "completed_at": event.RefusedAt,
		"result_submitted_at": event.RefusedAt, "first_response_at": gorm.Expr("LEAST(first_response_at, ?)", *event.RefusedAt),
		"updated_at": time.Now().UTC(), "version": task.Version + 1,
	}).Error; err != nil {
		return err
	}
	return tx.Create(&models.TaskEvent{
		TaskID: task.ID, Kind: "certificate_refused", Data: string(data), CreatedAt: *event.RefusedAt,
	}).Error
}
