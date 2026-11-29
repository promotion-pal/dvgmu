package storage

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"dvgmu/mdm/internal/domain/models"
	"dvgmu/mdm/internal/utils"
	"gorm.io/gorm"
)

type UserStorage struct {
	db *gorm.DB
}

func NewUserStorage(db *gorm.DB) *UserStorage {
	return &UserStorage{db: db}
}

func (s *UserStorage) UserFetch(ctx context.Context) ([]models.User, error) {
	var users []models.User
	err := s.userQuery(ctx).Order("id").Find(&users).Error
	if err != nil {
		return nil, fmt.Errorf("fetch users: %w", err)
	}
	return users, nil
}

func (s *UserStorage) UserByID(ctx context.Context, id int64) (*models.User, error) {
	var user models.User
	err := s.userQuery(ctx).First(&user, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("fetch user %d: %w", id, err)
	}
	return &user, nil
}

func (s *UserStorage) UserByIDs(ctx context.Context, ids []int64) ([]models.User, error) {
	if len(ids) == 0 {
		return []models.User{}, nil
	}
	var users []models.User
	if err := s.userQuery(ctx).Where("id IN ?", ids).Order("last_name, first_name, id").Find(&users).Error; err != nil {
		return nil, fmt.Errorf("fetch users by MDM IDs: %w", err)
	}
	return users, nil
}

func (s *UserStorage) UserSearch(ctx context.Context, query string, limit int) ([]models.User, error) {
	query = strings.TrimSpace(query)
	if len([]rune(query)) < 2 {
		return []models.User{}, nil
	}
	if limit < 1 || limit > 50 {
		limit = 20
	}
	var users []models.User
	db := s.userQuery(ctx)
	for _, token := range strings.Fields(query) {
		pattern := "%" + token + "%"
		db = db.Where("(last_name ILIKE ? OR first_name ILIKE ? OR patronymic ILIKE ? OR email ILIKE ? OR phone ILIKE ?)", pattern, pattern, pattern, pattern, pattern)
	}
	err := db.Order("last_name, first_name, id").Limit(limit).Find(&users).Error
	if err != nil {
		return nil, fmt.Errorf("search users in MDM: %w", err)
	}
	return users, nil
}

func (s *UserStorage) UserCreate(ctx context.Context, user *models.User) error {
	if err := s.db.WithContext(ctx).Create(user).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			return utils.ErrUserAlreadyExists
		}
		return fmt.Errorf("create user: %w", err)
	}
	return nil
}

func (s *UserStorage) UserUpdate(ctx context.Context, user *models.User) error {
	result := s.db.WithContext(ctx).Model(&models.User{}).Where("id = ?", user.ID).Updates(map[string]any{
		"first_name": user.FirstName,
		"last_name":  user.LastName,
		"patronymic": user.Patronymic,
		"email":      user.Email,
		"phone":      user.Phone,
		"birthday":   user.Birthday,
		"status":     user.Status,
		"updated_at": time.Now(),
	})
	if result.Error != nil {
		if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
			return utils.ErrUserAlreadyExists
		}
		return fmt.Errorf("update user %d: %w", user.ID, result.Error)
	}
	if result.RowsAffected == 0 {
		return utils.ErrUserNotFound
	}
	return nil
}

func (s *UserStorage) UserRolesSet(ctx context.Context, id int64, roles []models.UserRole) (*models.User, error) {
	var user models.User
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := ensureUserExists(tx, id); err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", id).Delete(&models.UserRole{}).Error; err != nil {
			return fmt.Errorf("delete user roles: %w", err)
		}
		for i := range roles {
			roles[i].UserID = id
		}
		if len(roles) > 0 {
			if err := tx.Create(&roles).Error; err != nil {
				return fmt.Errorf("set user roles: %w", err)
			}
		}
		return tx.Preload("Roles").First(&user, "id = ?", id).Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("set roles for user %d: %w", id, err)
	}
	return &user, nil
}

func (s *UserStorage) UserPermissionsSet(ctx context.Context, id int64, permissions []models.UserPermissionRecord) (*models.User, error) {
	var user models.User
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := ensureUserExists(tx, id); err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", id).Delete(&models.UserPermissionRecord{}).Error; err != nil {
			return fmt.Errorf("delete user permissions: %w", err)
		}
		for i := range permissions {
			permissions[i].UserID = id
		}
		if len(permissions) > 0 {
			if err := tx.Create(&permissions).Error; err != nil {
				return fmt.Errorf("set user permissions: %w", err)
			}
		}
		return tx.Preload("Roles").Preload("Permissions").First(&user, "id = ?", id).Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("set permissions for user %d: %w", id, err)
	}
	return &user, nil
}

func (s *UserStorage) userQuery(ctx context.Context) *gorm.DB {
	return s.db.WithContext(ctx).Preload("Roles").Preload("Permissions")
}

func ensureUserExists(tx *gorm.DB, id int64) error {
	var count int64
	if err := tx.Model(&models.User{}).Where("id = ?", id).Count(&count).Error; err != nil {
		return fmt.Errorf("check user exists: %w", err)
	}
	if count == 0 {
		return utils.ErrUserNotFound
	}
	return nil
}
