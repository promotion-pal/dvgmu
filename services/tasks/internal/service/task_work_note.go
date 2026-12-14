package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/storage"
)

func (s *TaskService) AddWorkNote(ctx context.Context, actor, uuid string, version int64, text, authorName string) (int64, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return 0, err
	}
	text = strings.TrimSpace(text)
	if version <= 0 || text == "" || strings.ContainsRune(text, 0) || utf8.RuneCountInString(text) > 4000 {
		return 0, fmt.Errorf("%w: positive expected_version and a note of 1–4000 characters required", ErrInvalidTask)
	}
	return s.storage.AddWorkNote(ctx, actor, id, version, text, authorName)
}

func (s *TaskService) ListWorkNotes(ctx context.Context, actor, uuid string, before int64) ([]storage.TaskWorkNote, int64, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return nil, 0, err
	}
	if before < 0 {
		return nil, 0, fmt.Errorf("%w: before_id must be non-negative", ErrInvalidTask)
	}
	const pageSize = 20
	notes, err := s.storage.ListWorkNotes(ctx, actor, id, before, pageSize+1)
	if err != nil {
		return nil, 0, err
	}
	if len(notes) > pageSize {
		return notes[:pageSize], notes[pageSize-1].ID, nil
	}
	return notes, 0, nil
}
