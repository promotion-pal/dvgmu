package storage

import (
	"encoding/json"
	"errors"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrTaskHandoffUnavailable = errors.New("очередь или начальный статус следующего этапа недоступны")

func snapshotTaskHandoffs(tx *gorm.DB, taskID, serviceID, initialStatusID int64) error {
	return tx.Exec(`
		INSERT INTO task_handoffs (task_id, position, queue_code, initial_status_id)
		SELECT ?, position, queue_code, ? FROM service_handoffs WHERE service_id = ?
	`, taskID, initialStatusID, serviceID).Error
}

// advanceTaskStage runs while the parent task is locked by the completion transaction.
func advanceTaskStage(tx *gorm.DB, task *models.Task, actorID, result string, now time.Time) (bool, error) {
	var next models.TaskHandoff
	err := tx.Where("task_id = ? AND advanced_at IS NULL", task.ID).Order("position").Take(&next).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	var status models.Status
	err = tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).
		Where("active AND NOT terminal").Take(&status, next.InitialStatusID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, ErrTaskHandoffUnavailable
	}
	if err != nil {
		return false, err
	}
	if err := lockStageQueue(tx, next.QueueCode, &task.StageDirectionID); err != nil {
		if errors.Is(err, ErrServiceWorkflowReference) {
			return false, ErrTaskHandoffUnavailable
		}
		return false, err
	}
	data, err := json.Marshal(struct {
		FromQueueCode        *string `json:"from_queue_code,omitempty"`
		ToQueueCode          string  `json:"to_queue_code"`
		PreviousAssigneeUUID string  `json:"previous_assignee_uuid"`
	}{task.QueueID, next.QueueCode, actorID})
	if err != nil {
		return false, err
	}
	if err := tx.Model(&next).Updates(map[string]any{
		"advanced_at": now, "previous_assignee": actorID, "stage_result": result,
	}).Error; err != nil {
		return false, err
	}

	task.QueueID, task.AssigneeUUID, task.StatusID = &next.QueueCode, nil, &next.InitialStatusID
	task.Version++
	task.UpdatedAt = now
	if err := tx.Model(task).Updates(map[string]any{
		"stage_direction_id": task.StageDirectionID, "queue_id": next.QueueCode, "assignee_uuid": nil, "status_id": next.InitialStatusID,
		"version": task.Version, "updated_at": now,
		"first_response_at": gorm.Expr("COALESCE(first_response_at, ?)", now),
	}).Error; err != nil {
		return false, err
	}
	event := models.TaskEvent{TaskID: task.ID, Kind: "stage_advanced", ActorID: &actorID, Data: string(data), CreatedAt: now}
	return true, tx.Create(&event).Error
}
