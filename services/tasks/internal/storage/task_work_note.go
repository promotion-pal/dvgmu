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

var ErrTaskWorkNoteUnavailable = errors.New("work notes can only be added to an open task")

type TaskWorkNote struct {
	ID         int64
	Text       string
	AuthorName string
	CreatedAt  time.Time
}

func (s *TaskStorage) AddWorkNote(ctx context.Context, actor, uuid string, version int64, text, authorName string) (int64, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		if err := tx.Select("id", "version", "completed_at").
			Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("uuid = ? AND assignee_uuid = ?", uuid, actor).Take(&task).Error; err != nil {
			return err
		}
		if task.Version != version {
			return ErrTaskVersionConflict
		}
		if task.CompletedAt != nil {
			return ErrTaskWorkNoteUnavailable
		}
		data, err := json.Marshal(struct {
			Text       string `json:"text"`
			AuthorName string `json:"author_name"`
		}{Text: text, AuthorName: authorName})
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		if err := tx.Model(&task).Updates(map[string]any{"version": version + 1, "updated_at": now}).Error; err != nil {
			return err
		}
		event := models.TaskEvent{TaskID: task.ID, Kind: "work_note", ActorID: &actor, Internal: true, Data: string(data), CreatedAt: now}
		return tx.Create(&event).Error
	})
	if err != nil {
		return 0, err
	}
	return version + 1, nil
}

func (s *TaskStorage) ListWorkNotes(ctx context.Context, actor, uuid string, before int64, limit int) ([]TaskWorkNote, error) {
	var notes []TaskWorkNote
	err := s.assignedTasksQuery(ctx, actor).
		Select("events.id, events.data->>'text' AS text, events.data->>'author_name' AS author_name, events.created_at").
		Joins(`LEFT JOIN task_events events ON events.task_id = tasks.id AND events.kind = 'work_note'
			AND (CAST(? AS bigint) = 0 OR events.id < ?)
			AND events.id > COALESCE((
				SELECT MAX(handoff.id) FROM task_events handoff
				WHERE handoff.task_id = tasks.id AND handoff.kind = 'stage_advanced'
			), 0)`, before, before).
		Where("tasks.uuid = ?", uuid).Order("events.id DESC").Limit(limit).Find(&notes).Error
	if err != nil {
		return nil, err
	}
	if len(notes) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	if notes[0].ID == 0 {
		return nil, nil
	}
	return notes, nil
}
