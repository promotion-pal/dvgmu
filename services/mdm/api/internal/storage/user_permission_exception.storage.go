package storage

import (
	"context"

	"dvgmu/api/internal/domain/models"
)

func (s *UserStorage) UserPermissionExceptionsFetch(ctx context.Context) ([]models.UserPermission, error) {
	var grants []models.UserPermission
	err := s.db.WithContext(ctx).Order("user_id, permission").Find(&grants).Error
	return grants, err
}

func (s *UserStorage) UserPermissionExceptionSave(ctx context.Context, grant *models.UserPermission) error {
	res := s.db.WithContext(ctx).Raw(`
        INSERT INTO user_permissions(user_id, permission, reason, granted_by, expires_at)
        SELECT id, ?, ?, ?, ? FROM users WHERE id = ?
        ON CONFLICT (user_id, permission) DO UPDATE SET
            reason = excluded.reason, granted_by = excluded.granted_by,
            created_at = excluded.created_at, expires_at = excluded.expires_at
        RETURNING *`, grant.Permission, grant.Reason, grant.GrantedBy, grant.ExpiresAt, grant.UserID).Scan(grant)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return models.ErrUserNotFound
	}
	return nil
}

func (s *UserStorage) UserPermissionExceptionDelete(ctx context.Context, id int64) error {
	res := s.db.WithContext(ctx).Where("id = ?", id).Delete(&models.UserPermission{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return models.ErrPermissionExceptionNotFound
	}
	return nil
}
