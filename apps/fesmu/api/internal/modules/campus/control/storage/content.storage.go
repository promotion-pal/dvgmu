package storage

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"

	"dvgmu/api/internal/modules/campus/control/domain/models"
)

type ContentStorage struct{ db *gorm.DB }

func NewContentStorage(db *gorm.DB) *ContentStorage { return &ContentStorage{db: db} }

func (s *ContentStorage) List(ctx context.Context, collection string, publishedOnly bool) ([]models.ContentEntry, error) {
	var entries []models.ContentEntry
	query := s.db.WithContext(ctx).Model(&models.ContentEntry{})
	if collection != "" {
		query = query.Where("collection = ?", collection)
	}
	if publishedOnly {
		query = query.Where("status = ?", "published")
	}
	if err := query.Order("sort_order ASC, id ASC").Find(&entries).Error; err != nil {
		return nil, fmt.Errorf("list content: %w", err)
	}
	return entries, nil
}

func (s *ContentStorage) FetchPublished(ctx context.Context, collection, slug string) (*models.ContentEntry, error) {
	var entry models.ContentEntry
	if err := s.db.WithContext(ctx).Where("collection = ? AND slug = ? AND status = ?", collection, slug, "published").First(&entry).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, gorm.ErrRecordNotFound
		}
		return nil, fmt.Errorf("fetch content: %w", err)
	}
	return &entry, nil
}

func (s *ContentStorage) Save(ctx context.Context, entry *models.ContentEntry) error {
	if entry.ID == 0 {
		return s.db.WithContext(ctx).Create(entry).Error
	}
	result := s.db.WithContext(ctx).Model(entry).Updates(map[string]any{"collection": entry.Collection, "slug": entry.Slug, "title": entry.Title, "data_json": entry.DataJSON, "sort_order": entry.SortOrder, "updated_at": time.Now().UTC()})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (s *ContentStorage) Publish(ctx context.Context, id int64, published bool) (*models.ContentEntry, error) {
	var entry models.ContentEntry
	if err := s.db.WithContext(ctx).First(&entry, id).Error; err != nil {
		return nil, err
	}
	entry.Status = "draft"
	entry.PublishedAt = nil
	if published {
		now := time.Now().UTC()
		entry.Status = "published"
		entry.PublishedAt = &now
		entry.UpdatedAt = now
	} else {
		entry.UpdatedAt = time.Now().UTC()
	}
	if err := s.db.WithContext(ctx).Save(&entry).Error; err != nil {
		return nil, err
	}
	return &entry, nil
}

func (s *ContentStorage) Delete(ctx context.Context, id int64) error {
	result := s.db.WithContext(ctx).Delete(&models.ContentEntry{}, id)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
