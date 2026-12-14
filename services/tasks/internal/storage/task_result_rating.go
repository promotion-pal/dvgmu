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

var ErrResultRatingUnavailable = errors.New("result rating is unavailable for the current task state")

const resultCanBeRated = `(tasks.completed_at IS NOT NULL AND tasks.result_rating IS NULL AND EXISTS (
	SELECT 1 FROM task_events
	WHERE task_id = tasks.id AND created_at = tasks.completed_at AND kind IN ('completed', 'result_accepted')
))`

func (s *TaskStorage) RateResult(ctx context.Context, author, uuid string, version int64, rating int32) (int64, error) {
	var nextVersion int64
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		if err := tx.Select("id", "version").Where("uuid = ? AND author_id = ?", uuid, author).
			Clauses(clause.Locking{Strength: "UPDATE"}).Take(&task).Error; err != nil {
			return err
		}
		if task.Version != version {
			return ErrTaskVersionConflict
		}

		now := time.Now().UTC()
		version := task.Version + 1
		result := tx.Model(&task).Where(resultCanBeRated).Updates(map[string]any{
			"result_rating": rating, "version": version, "updated_at": now,
		})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return ErrResultRatingUnavailable
		}
		data, err := json.Marshal(struct {
			Rating int32 `json:"rating"`
		}{Rating: rating})
		if err != nil {
			return err
		}
		nextVersion = version
		return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: "result_rated", ActorID: &author, Data: string(data), CreatedAt: now}).Error
	})
	return nextVersion, err
}
