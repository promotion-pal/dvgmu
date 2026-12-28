package service

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"dvgmu/dormitory/internal/domain/models"
	"dvgmu/dormitory/internal/storage"
)

var ErrInvalidAccessRequest = errors.New("invalid access request")

type AccessRequestRepository interface {
	Create(context.Context, *models.AccessRequest) error
	Fetch(context.Context, *int64) ([]models.AccessRequest, []models.AccessRequestEvent, error)
	BeginReview(context.Context, int64, int64, bool, string) (*models.AccessRequest, error)
	FinishReview(context.Context, int64, int64, bool, string) (*models.AccessRequest, error)
}

type AccessRequestService struct{ repository AccessRequestRepository }

func NewAccessRequestService(repository *storage.AccessRequestStorage) *AccessRequestService {
	return &AccessRequestService{repository: repository}
}

func (s *AccessRequestService) Create(ctx context.Context, userID, groupID int64, groupName, reason string) (*models.AccessRequest, error) {
	reason = strings.TrimSpace(reason)
	groupName = strings.TrimSpace(groupName)
	if userID <= 0 || groupID <= 0 || groupName == "" || reason == "" || utf8.RuneCountInString(reason) > 500 {
		return nil, ErrInvalidAccessRequest
	}
	request := &models.AccessRequest{UserID: userID, GroupID: groupID, GroupName: groupName, Reason: reason, Status: models.AccessRequestPending}
	if err := s.repository.Create(ctx, request); err != nil {
		return nil, err
	}
	return request, nil
}

func (s *AccessRequestService) Fetch(ctx context.Context, userID *int64) ([]models.AccessRequest, []models.AccessRequestEvent, error) {
	return s.repository.Fetch(ctx, userID)
}

func (s *AccessRequestService) BeginReview(ctx context.Context, id, actorID int64, approve bool, comment string) (*models.AccessRequest, error) {
	if id <= 0 || actorID <= 0 || utf8.RuneCountInString(comment) > 1000 {
		return nil, ErrInvalidAccessRequest
	}
	return s.repository.BeginReview(ctx, id, actorID, approve, strings.TrimSpace(comment))
}

func (s *AccessRequestService) FinishReview(ctx context.Context, id, actorID int64, success bool, comment string) (*models.AccessRequest, error) {
	return s.repository.FinishReview(ctx, id, actorID, success, strings.TrimSpace(comment))
}
