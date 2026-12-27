package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
)

var ErrInvalidQueue = errors.New("invalid queue")

type QueueService struct {
	storage *storage.QueueStorage
}

func NewQueueService(storage *storage.QueueStorage) *QueueService {
	return &QueueService{storage: storage}
}

func (s *QueueService) Create(ctx context.Context, code, name string) (models.Queue, error) {
	queue := models.Queue{Code: strings.TrimSpace(code), Name: strings.TrimSpace(name), Active: true}
	if !catalogCodePattern.MatchString(queue.Code) || !validCatalogName(queue.Name) {
		return models.Queue{}, fmt.Errorf("%w: provide a valid code and name", ErrInvalidQueue)
	}
	err := s.storage.Create(ctx, &queue)
	return queue, err
}

func (s *QueueService) Get(ctx context.Context, code string) (models.Queue, error) {
	code = strings.TrimSpace(code)
	if !validQueueLookupCode(code) {
		return models.Queue{}, fmt.Errorf("%w: provide a valid code", ErrInvalidQueue)
	}
	return s.storage.Get(ctx, code)
}

func (s *QueueService) List(ctx context.Context, afterCode string, active *bool, pageSize int32) ([]models.Queue, string, error) {
	limit, err := queuePageSize(afterCode, pageSize)
	if err != nil {
		return nil, "", err
	}
	queues, err := s.storage.List(ctx, afterCode, active, limit+1)
	if err != nil {
		return nil, "", err
	}
	page, next := queuePage(queues, limit)
	return page, next, nil
}

func (s *QueueService) ListMine(ctx context.Context, viewerID, afterCode string, active *bool, pageSize int32) ([]models.Queue, string, error) {
	limit, err := queuePageSize(afterCode, pageSize)
	if err != nil {
		return nil, "", err
	}
	queues, err := s.storage.ListMine(ctx, viewerID, afterCode, active, limit+1)
	if err != nil {
		return nil, "", err
	}
	page, next := queuePage(queues, limit)
	return page, next, nil
}

func queuePageSize(afterCode string, pageSize int32) (int, error) {
	if (afterCode != "" && !validQueueLookupCode(afterCode)) || pageSize < 0 || pageSize > 100 {
		return 0, fmt.Errorf("%w: provide a valid after_code and page_size", ErrInvalidQueue)
	}
	if pageSize == 0 {
		return 50, nil
	}
	return int(pageSize), nil
}

func queuePage(queues []models.Queue, limit int) ([]models.Queue, string) {
	if len(queues) > limit {
		return queues[:limit], queues[limit-1].Code
	}
	return queues, ""
}

func (s *QueueService) Update(ctx context.Context, code string, name *string, active *bool) (models.Queue, error) {
	code = strings.TrimSpace(code)
	if !validQueueLookupCode(code) {
		return models.Queue{}, fmt.Errorf("%w: provide a valid code", ErrInvalidQueue)
	}
	changes := make(map[string]any)
	if name != nil {
		normalizedName := strings.TrimSpace(*name)
		if !validCatalogName(normalizedName) {
			return models.Queue{}, fmt.Errorf("%w: provide a valid name", ErrInvalidQueue)
		}
		changes["name"] = normalizedName
	}
	if active != nil {
		changes["active"] = *active
	}
	if len(changes) == 0 {
		return models.Queue{}, fmt.Errorf("%w: provide a name or active state to update", ErrInvalidQueue)
	}
	return s.storage.Update(ctx, code, changes)
}

// Imported queue IDs can predate the format enforced for new queues.
func validQueueLookupCode(code string) bool {
	return code != "" && !strings.ContainsRune(code, 0) && utf8.RuneCountInString(code) <= 64
}

func (s *QueueService) GetReviewQueue(ctx context.Context) (*string, error) {
	return s.storage.GetReviewQueue(ctx)
}

func (s *QueueService) UpdateReviewQueue(ctx context.Context, queueCode *string) (*string, error) {
	if queueCode != nil {
		code := strings.TrimSpace(*queueCode)
		if !validQueueLookupCode(code) {
			return nil, fmt.Errorf("%w: provide a valid queue_code", ErrInvalidQueue)
		}
		queueCode = &code
	}
	if err := s.storage.UpdateReviewQueue(ctx, queueCode); err != nil {
		return nil, err
	}
	return queueCode, nil
}

func (s *QueueService) RecoverReviewTask(ctx context.Context, actor, number, expected string) error {
	number = strings.TrimSpace(number)
	if number == "" || !validQueueLookupCode(expected) {
		return ErrInvalidQueue
	}
	return s.storage.RecoverReviewTask(ctx, actor, number, expected)
}
