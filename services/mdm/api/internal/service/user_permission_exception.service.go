package service

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"dvgmu/api/internal/domain/models"
	"fesmu/contract/mdm/enum"
)

var (
	ErrPermissionAdmin  = errors.New("требуется действующий администратор")
	ErrPermissionReason = errors.New("укажите основание от 1 до 500 символов")
	ErrPermissionExpiry = errors.New("срок окончания должен быть в будущем")
)

func (s *UserService) PermissionAdmin(ctx context.Context, actor string) (string, error) {
	user, err := s.UserByUUID(ctx, actor)
	if errors.Is(err, models.ErrUserNotFound) {
		return "", ErrPermissionAdmin
	}
	if err != nil {
		return "", err
	}
	if user.Status != enum.UserStatus_USER_STATUS_ACTIVE || !slices.Contains(user.RoleList(), enum.UserRole_USER_ROLE_ADMIN) {
		return "", ErrPermissionAdmin
	}
	return user.UUID, nil
}

func (s *UserService) UserPermissionExceptionsFetch(ctx context.Context) ([]models.UserPermission, error) {
	return s.provider.UserPermissionExceptionsFetch(ctx)
}

func (s *UserService) UserPermissionExceptionSave(ctx context.Context, grant *models.UserPermission) error {
	perms, err := models.NormalizePermissions([]string{grant.Permission})
	if err != nil {
		return err
	}
	grant.Permission = perms[0]
	grant.Reason = strings.TrimSpace(grant.Reason)
	if grant.Reason == "" || utf8.RuneCountInString(grant.Reason) > 500 {
		return ErrPermissionReason
	}
	if grant.ExpiresAt != nil && !grant.ExpiresAt.After(time.Now()) {
		return ErrPermissionExpiry
	}
	if err := s.saver.UserPermissionExceptionSave(ctx, grant); err != nil {
		return err
	}
	s.log.Info("permission exception saved", "id", grant.PermissionID, "user_id", grant.UserID, "permission", grant.Permission, "actor", grant.GrantedBy)
	return nil
}

func (s *UserService) UserPermissionExceptionDelete(ctx context.Context, id int64, actor string) error {
	if err := s.saver.UserPermissionExceptionDelete(ctx, id); err != nil {
		return err
	}
	s.log.Info("permission exception deleted", "id", id, "actor", actor)
	return nil
}
