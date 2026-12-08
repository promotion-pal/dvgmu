package service

import (
	"context"
	"fmt"
	"strings"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	"github.com/google/uuid"
)

type DirectionAccessService struct {
	store             *storage.DirectionStorage
	requireActiveUser func(context.Context, string) error
}

func NewDirectionAccessService(store *storage.DirectionStorage, requireActiveUser func(context.Context, string) error) *DirectionAccessService {
	return &DirectionAccessService{store: store, requireActiveUser: requireActiveUser}
}

func (s *DirectionAccessService) Grant(ctx context.Context, directionID int64, role models.DirectionAccessRole, userUUID string) error {
	id, err := parseDirectionAccessUUID(userUUID, "user_uuid")
	if err != nil {
		return err
	}
	if err := s.requireDirection(ctx, directionID, role); err != nil {
		return err
	}
	if err := s.requireActiveUser(ctx, id); err != nil {
		return err
	}
	return s.store.GrantAccess(ctx, models.DirectionAccess{DirectionID: directionID, Role: role, UserUUID: id})
}

func (s *DirectionAccessService) List(ctx context.Context, directionID int64, role models.DirectionAccessRole, after string, pageSize int32) ([]string, string, error) {
	if pageSize < 0 || pageSize > 100 {
		return nil, "", fmt.Errorf("%w: page_size must be between 0 and 100", ErrInvalidDirection)
	}
	if pageSize == 0 {
		pageSize = 50
	}
	if after != "" {
		id, err := parseDirectionAccessUUID(after, "after_user_uuid")
		if err != nil {
			return nil, "", err
		}
		after = id
	}
	if err := s.requireDirection(ctx, directionID, role); err != nil {
		return nil, "", err
	}
	size := int(pageSize)
	users, err := s.store.ListAccess(ctx, directionID, role, after, size+1)
	if err != nil {
		return nil, "", err
	}
	if len(users) <= size {
		return users, "", nil
	}
	return users[:size], users[size-1], nil
}

func (s *DirectionAccessService) Revoke(ctx context.Context, directionID int64, role models.DirectionAccessRole, userUUID string) error {
	id, err := parseDirectionAccessUUID(userUUID, "user_uuid")
	if err != nil {
		return err
	}
	if err := s.requireDirection(ctx, directionID, role); err != nil {
		return err
	}
	return s.store.RevokeAccess(ctx, models.DirectionAccess{DirectionID: directionID, Role: role, UserUUID: id})
}

func (s *DirectionAccessService) requireDirection(ctx context.Context, directionID int64, role models.DirectionAccessRole) error {
	if directionID <= 0 {
		return fmt.Errorf("%w: provide a positive direction_id", ErrInvalidDirection)
	}
	if role != models.DirectionAssigner && role != models.DirectionExecutor && role != models.DirectionRegistrar && role != models.DirectionPriorityEditor && role != models.DirectionDeadlineEditor {
		return fmt.Errorf("%w: provide a valid direction access role", ErrInvalidDirection)
	}
	_, err := s.store.Get(ctx, directionID)
	return err
}

func parseDirectionAccessUUID(value, field string) (string, error) {
	id, err := uuid.Parse(strings.TrimSpace(value))
	if err != nil || id == uuid.Nil {
		return "", fmt.Errorf("%w: provide a valid %s", ErrInvalidDirection, field)
	}
	return id.String(), nil
}
