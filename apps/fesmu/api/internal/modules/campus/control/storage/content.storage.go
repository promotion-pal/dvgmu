package storage

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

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
	result := s.db.WithContext(ctx).Model(entry).Clauses(clause.Returning{}).Updates(map[string]any{"collection": entry.Collection, "slug": entry.Slug, "title": entry.Title, "data_json": entry.DataJSON, "sort_order": entry.SortOrder, "updated_at": time.Now().UTC()})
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
	now := time.Now().UTC()
	changes := map[string]any{"status": "draft", "published_at": nil, "updated_at": now}
	if published {
		changes["status"] = "published"
		changes["published_at"] = now
	}
	result := s.db.WithContext(ctx).Model(&entry).Where("id = ?", id).Clauses(clause.Returning{}).Updates(changes)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, gorm.ErrRecordNotFound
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
