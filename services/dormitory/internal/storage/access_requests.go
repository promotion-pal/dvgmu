package storage

import (
	"context"
	"errors"
	"fmt"
	"time"

	"dvgmu/dormitory/internal/domain/models"
	"dvgmu/dormitory/internal/utils"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrAccessRequestExists = errors.New("an open request for this group already exists")
var ErrAccessRequestConflict = errors.New("access request is no longer awaiting review")
var ErrAccessRequestSelfReview = errors.New("requester cannot review their own access request")

type AccessRequestStorage struct{ db *gorm.DB }

func NewAccessRequestStorage(db *gorm.DB) *AccessRequestStorage { return &AccessRequestStorage{db: db} }

func (s *AccessRequestStorage) Create(ctx context.Context, request *models.AccessRequest) error {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(request).Error; err != nil {
			return err
		}
		return tx.Create(&models.AccessRequestEvent{
			RequestID: request.ID, ActorUserID: request.UserID, Action: "request_submitted", Comment: request.Reason,
		}).Error
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.Is(err, gorm.ErrDuplicatedKey) || (errors.As(err, &pgErr) && pgErr.Code == "23505") {
			return ErrAccessRequestExists
		}
		return fmt.Errorf("create dormitory access request: %w", err)
	}
	return nil
}

func (s *AccessRequestStorage) Fetch(ctx context.Context, userID *int64) ([]models.AccessRequest, []models.AccessRequestEvent, error) {
	query := s.db.WithContext(ctx).Order("requested_at DESC, id DESC")
	if userID != nil {
		query = query.Where("user_id = ?", *userID)
	}
	var requests []models.AccessRequest
	if err := query.Find(&requests).Error; err != nil {
		return nil, nil, fmt.Errorf("fetch dormitory access requests: %w", err)
	}
	if len(requests) == 0 {
		return requests, []models.AccessRequestEvent{}, nil
	}
	ids := make([]int64, 0, len(requests))
	for _, request := range requests {
		ids = append(ids, request.ID)
	}
	var events []models.AccessRequestEvent
	if err := s.db.WithContext(ctx).Where("request_id IN ?", ids).Order("created_at, id").Find(&events).Error; err != nil {
		return nil, nil, fmt.Errorf("fetch dormitory access request history: %w", err)
	}
	return requests, events, nil
}

func (s *AccessRequestStorage) BeginReview(ctx context.Context, id, actorID int64, approve bool, comment string) (*models.AccessRequest, error) {
	var request models.AccessRequest
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&request, id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return utils.ErrRegistrationNotFound
			}
			return err
		}
		if request.Status != models.AccessRequestPending && request.Status != models.AccessRequestFailed && request.Status != models.AccessRequestApproving {
			return ErrAccessRequestConflict
		}
		if request.UserID == actorID {
			return ErrAccessRequestSelfReview
		}
		now := time.Now().UTC()
		action := "approval_started"
		status := models.AccessRequestApproving
		if !approve {
			if request.Status == models.AccessRequestApproving {
				return ErrAccessRequestConflict
			}
			action = "rejected"
			status = models.AccessRequestRejected
			request.ReviewedAt = &now
		}
		request.Status = status
		request.ReviewerUserID = &actorID
		request.DecisionComment = comment
		request.UpdatedAt = now
		if err := tx.Model(&request).Select("status", "reviewer_user_id", "decision_comment", "reviewed_at", "updated_at").Updates(&request).Error; err != nil {
			return err
		}
		return tx.Create(&models.AccessRequestEvent{RequestID: id, ActorUserID: actorID, Action: action, Comment: comment}).Error
	})
	if err != nil {
		return nil, err
	}
	return &request, nil
}

func (s *AccessRequestStorage) FinishReview(ctx context.Context, id, actorID int64, success bool, comment string) (*models.AccessRequest, error) {
	var request models.AccessRequest
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&request, id).Error; err != nil {
			return err
		}
		if request.Status == models.AccessRequestApproved && success {
			return nil
		}
		if request.Status != models.AccessRequestApproving {
			return ErrAccessRequestConflict
		}
		now := time.Now().UTC()
		action := "approved"
		status := models.AccessRequestApproved
		request.ReviewedAt = &now
		if !success {
			action = "grant_failed"
			status = models.AccessRequestFailed
			request.ReviewedAt = nil
		}
		request.Status = status
		request.ReviewerUserID = &actorID
		request.DecisionComment = comment
		request.UpdatedAt = now
		if err := tx.Model(&request).Select("status", "reviewer_user_id", "decision_comment", "reviewed_at", "updated_at").Updates(&request).Error; err != nil {
			return err
		}
		return tx.Create(&models.AccessRequestEvent{RequestID: id, ActorUserID: actorID, Action: action, Comment: comment}).Error
	})
	if err != nil {
		return nil, err
	}
	return &request, nil
}
