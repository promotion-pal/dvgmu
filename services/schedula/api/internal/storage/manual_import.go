package storage

import (
	"context"

	"dvgmu/schedula/internal/domain/models"
)

func (s *Storage) InsertCatalogSubject(ctx context.Context, subject models.Subject) (created, conflict bool, err error) {
	db := s.db.WithContext(ctx)
	var matches []struct {
		models.Subject
		SameName bool
	}
	err = db.Table("subjects").Select("subjects.*, lower(name) = lower(?) AS same_name", subject.Name).
		Where("id = ? OR lower(name) = lower(?)", subject.ID, subject.Name).Find(&matches).Error
	if err != nil {
		return false, false, err
	}
	for _, match := range matches {
		if !match.SameName || match.DepartmentID != subject.DepartmentID {
			return false, true, nil
		}
	}
	if len(matches) != 0 {
		return false, false, nil
	}
	err = db.Create(&subject).Error
	return err == nil, false, err
}
