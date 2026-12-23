package storage

import (
	"context"

	"dvgmu/schedula/internal/domain/models"
)

func (s *Storage) InsertCatalogSubjects(ctx context.Context, subjects []models.Subject) error {
	if len(subjects) == 0 {
		return nil
	}
	return s.db.WithContext(ctx).CreateInBatches(subjects, 500).Error
}
