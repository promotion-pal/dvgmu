package storage

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrResultDisputeUnavailable = errors.New("result dispute is unavailable for the current task state")
var ErrDisputeReturnPath = errors.New("Из статуса возврата после оспаривания нельзя завершить заявку. Проверьте переходы начала и завершения работы.")

func (s *TaskStorage) DisputeResult(ctx context.Context, author, uuid string, version int64, reason string) (models.Task, error) {
	var task models.Task
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("uuid = ? AND author_id = ?", uuid, author).
			Clauses(clause.Locking{Strength: "UPDATE"}).Take(&task).Error; err != nil {
			return err
		}
		if task.Version != version {
			return ErrTaskVersionConflict
		}
		now := time.Now().UTC()
		if task.CompletedAt == nil || task.StatusID == nil || task.ServiceID == nil || task.DisputeDueAt == nil ||
			task.DisputeReturnStatusID == nil || !now.Before(*task.DisputeDueAt) {
			return ErrResultDisputeUnavailable
		}
		// A rejected reservation may have already been taken by someone else.
		var released bool
		if err := tx.Raw("SELECT EXISTS (SELECT 1 FROM task_room_bookings WHERE task_id=? AND NOT confirmed)", task.ID).Scan(&released).Error; err != nil {
			return err
		}
		if released {
			return ErrResultDisputeUnavailable
		}
		if err := lockDisputeReturnStatus(tx, *task.ServiceID, *task.DisputeReturnStatusID); err != nil {
			return err
		}

		data, err := json.Marshal(struct {
			FromStatusID int64  `json:"from_status_id"`
			ToStatusID   int64  `json:"to_status_id"`
			Reason       string `json:"reason"`
		}{*task.StatusID, *task.DisputeReturnStatusID, reason})
		if err != nil {
			return err
		}
		task.StatusID, task.UpdatedAt = task.DisputeReturnStatusID, now
		task.Version++
		task.CompletedAt, task.ResultSubmittedAt, task.DisputeDueAt, task.DisputeReturnStatusID = nil, nil, nil, nil
		if err := tx.Model(&task).Updates(map[string]any{
			"status_id": task.StatusID, "updated_at": now, "version": task.Version,
			"completed_at": nil, "result_submitted_at": nil, "result_rating": nil, "dispute_due_at": nil, "dispute_return_status_id": nil,
		}).Error; err != nil {
			return err
		}
		return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: "result_disputed", ActorID: &author, Data: string(data), CreatedAt: now}).Error
	})
	return task, err
}

func openResultDisputeWindow(tx *gorm.DB, task *models.Task, now time.Time, changes map[string]any) error {
	var config models.ServiceResultDisputeSettings
	err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Take(&config, *task.ServiceID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := lockDisputeReturnStatus(tx, *task.ServiceID, config.ReturnStatusID); err != nil {
		return err
	}
	minutes := config.DisputeTimeoutMinutes
	due := now.AddDate(0, 0, int(minutes/1440)).Add(time.Duration(minutes%1440) * time.Minute)
	task.DisputeDueAt, task.DisputeReturnStatusID = &due, &config.ReturnStatusID
	changes["dispute_due_at"], changes["dispute_return_status_id"] = due, config.ReturnStatusID
	return nil
}

func (s *ServiceSettingsStorage) GetResultDisputeSettings(ctx context.Context, serviceID int64) (models.ServiceResultDisputeSettings, error) {
	var config models.ServiceResultDisputeSettings
	err := s.db.WithContext(ctx).Table("services").
		Select("services.id AS service_id, COALESCE(config.return_status_id, 0) AS return_status_id, COALESCE(config.dispute_timeout_minutes, 0) AS dispute_timeout_minutes").
		Joins("LEFT JOIN service_result_dispute_settings config ON config.service_id = services.id").
		Where("services.id = ?", serviceID).Take(&config).Error
	return config, err
}

func (s *ServiceSettingsStorage) UpdateResultDisputeSettings(ctx context.Context, serviceID int64, config *models.ServiceResultDisputeSettings) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&service, serviceID).Error; err != nil {
			return err
		}
		if config == nil {
			return tx.Delete(&models.ServiceResultDisputeSettings{}, serviceID).Error
		}
		if err := lockDisputeReturnStatus(tx, serviceID, config.ReturnStatusID); err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "service_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"return_status_id", "dispute_timeout_minutes"}),
		}).Create(config).Error
	})
}

func checkDisputeSettings(tx *gorm.DB, serviceID int64) error {
	var config models.ServiceResultDisputeSettings
	err := tx.Take(&config, serviceID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	return lockDisputeReturnStatus(tx, serviceID, config.ReturnStatusID)
}

func lockDisputeReturnStatus(tx *gorm.DB, serviceID, id int64) error {
	var status models.Status
	err := tx.Select("id").Where("active AND NOT terminal").Clauses(clause.Locking{Strength: "SHARE"}).Take(&status, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrResultDisputeUnavailable
	}
	if err != nil {
		return err
	}
	var reachable bool
	if err := tx.Raw(`SELECT EXISTS (
		SELECT 1 FROM service_complete_transitions c
		JOIN statuses src ON src.id = c.from_status_id AND src.active AND NOT src.terminal
		JOIN statuses dst ON dst.id = c.to_status_id AND dst.active AND dst.terminal
		LEFT JOIN service_start_transitions s ON s.service_id = c.service_id AND s.to_status_id = c.from_status_id
		WHERE c.service_id = ? AND (c.from_status_id = ? OR s.from_status_id = ?)
	)`, serviceID, id, id).Scan(&reachable).Error; err != nil {
		return err
	}
	if !reachable {
		return ErrDisputeReturnPath
	}
	return nil
}
