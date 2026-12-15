package service

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"

	"dvgmu/api/internal/modules/campus/control/domain/models"
	"dvgmu/api/internal/modules/campus/control/storage"
)

var slugPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,179}$`)

type ContentService struct{ storage *storage.ContentStorage }

func NewContentService(storage *storage.ContentStorage) *ContentService {
	return &ContentService{storage: storage}
}

func (s *ContentService) List(ctx context.Context, collection string, publishedOnly bool) ([]models.ContentEntry, error) {
	return s.storage.List(ctx, strings.TrimSpace(collection), publishedOnly)
}

func (s *ContentService) FetchPublished(ctx context.Context, collection, slug string) (*models.ContentEntry, error) {
	return s.storage.FetchPublished(ctx, strings.TrimSpace(collection), strings.TrimSpace(slug))
}

func (s *ContentService) Save(ctx context.Context, entry models.ContentEntry) (*models.ContentEntry, error) {
	entry.Collection = strings.TrimSpace(entry.Collection)
	entry.Slug = strings.TrimSpace(strings.ToLower(entry.Slug))
	entry.Title = strings.TrimSpace(entry.Title)
	if entry.Collection == "" || utf8.RuneCountInString(entry.Collection) > 80 {
		return nil, errors.New("collection must be 1..80 characters")
	}
	if !slugPattern.MatchString(entry.Slug) {
		return nil, errors.New("slug must contain lowercase latin letters, digits and hyphens")
	}
	if entry.Title == "" || utf8.RuneCountInString(entry.Title) > 300 {
		return nil, errors.New("title must be 1..300 characters")
	}
	if entry.DataJSON == "" {
		entry.DataJSON = "{}"
	}
	var data any
	if err := json.Unmarshal([]byte(entry.DataJSON), &data); err != nil {
		return nil, errors.New("data_json must be valid JSON")
	}
	if _, ok := data.(map[string]any); !ok {
		return nil, errors.New("data_json must be a JSON object")
	}
	if err := s.storage.Save(ctx, &entry); err != nil {
		return nil, err
	}
	return &entry, nil
}

func (s *ContentService) Publish(ctx context.Context, id int64, published bool) (*models.ContentEntry, error) {
	if id <= 0 {
		return nil, errors.New("id is required")
	}
	entry, err := s.storage.Publish(ctx, id, published)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, gorm.ErrRecordNotFound
	}
	return entry, err
}

func (s *ContentService) Delete(ctx context.Context, id int64) error {
	if id <= 0 {
		return errors.New("id is required")
	}
	return s.storage.Delete(ctx, id)
}
