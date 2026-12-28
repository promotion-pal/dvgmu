package storage

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"dvgmu/mdm/internal/domain/models"
	"dvgmu/mdm/internal/utils"
	enum "fesmu/contract/mdm/enum"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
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

func (s *UserStorage) UserByUUID(ctx context.Context, uuid string) (*models.User, error) {
	var user models.User
	err := s.userQuery(ctx).First(&user, "uuid = ?", uuid).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("fetch user by UUID: %w", err)
	}
	return &user, nil
}

func (s *UserStorage) PermissionGroupMembersFetch(ctx context.Context, id int64) (bool, []string, error) {
	var groupExists bool
	if err := s.db.WithContext(ctx).Model(&models.PermissionGroup{}).Select("count(*) > 0").Where("id = ?", id).Scan(&groupExists).Error; err != nil {
		return false, nil, fmt.Errorf("check permission group: %w", err)
	}
	if !groupExists {
		return false, nil, nil
	}
	var uuids []string
	err := s.db.WithContext(ctx).Table("users").Select("users.uuid").Joins("JOIN user_permission_groups ON user_permission_groups.user_id = users.id").Where("user_permission_groups.permission_group_id = ? AND users.status = ?", id, enum.UserStatus_USER_STATUS_ACTIVE).Order("users.uuid").Scan(&uuids).Error
	if err != nil {
		return false, nil, fmt.Errorf("fetch permission group members: %w", err)
	}
	return true, uuids, nil
}

func (s *UserStorage) PermissionGroupMemberAdd(ctx context.Context, userID, groupID, actorUserID, sourceRequestID int64) (bool, error) {
	added := false
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var user models.User
		if err := s.userQueryWith(tx).First(&user, "users.id = ?", userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return utils.ErrUserNotFound
			}
			return err
		}
		if user.Status != enum.UserStatus_USER_STATUS_ACTIVE {
			return utils.ErrUserNotFound
		}
		var actorCount, groupCount int64
		if err := tx.Model(&models.User{}).Where("id = ?", actorUserID).Count(&actorCount).Error; err != nil {
			return err
		}
		if err := tx.Model(&models.PermissionGroup{}).Where("id = ?", groupID).Count(&groupCount).Error; err != nil {
			return err
		}
		if actorCount != 1 || groupCount != 1 {
			return utils.ErrPermissionGroupNotFound
		}
		var eligible int64
		if err := tx.Model(&models.PermissionGroupPermission{}).
			Where("permission_group_id = ? AND permission = ?", groupID, enum.UserPermission_USER_PERMISSION_DORMITORY_EMPLOYEE_REGISTER).
			Count(&eligible).Error; err != nil {
			return err
		}
		if eligible == 0 {
			return utils.ErrPermissionGroupNotFound
		}
		var prior, membership int64
		if err := tx.Table("permission_group_membership_events").
			Where("source = ? AND source_request_id = ? AND user_id = ? AND permission_group_id = ?", "dormitory_access_request", sourceRequestID, userID, groupID).
			Count(&prior).Error; err != nil {
			return err
		}
		if prior > 0 {
			if err := tx.Model(&models.UserPermissionGroup{}).Where("user_id = ? AND permission_group_id = ?", userID, groupID).Count(&membership).Error; err != nil {
				return err
			}
			if membership > 0 {
				return nil
			}
			result := tx.Exec("INSERT INTO user_permission_groups (user_id, permission_group_id) VALUES (?, ?) ON CONFLICT DO NOTHING", userID, groupID)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected > 0 {
				return tx.Exec(`INSERT INTO permission_group_membership_events
					(user_id, permission_group_id, actor_user_id, action, source, source_request_id)
					VALUES (?, ?, ?, 'restored', 'dormitory_access_request', ?)`, userID, groupID, actorUserID, sourceRequestID).Error
			}
			return nil
		}
		result := tx.Exec("INSERT INTO user_permission_groups (user_id, permission_group_id) VALUES (?, ?) ON CONFLICT DO NOTHING", userID, groupID)
		if result.Error != nil {
			return result.Error
		}
		added = result.RowsAffected > 0
		action := "already_member"
		if added {
			action = "added"
		}
		return tx.Exec(`INSERT INTO permission_group_membership_events
			(user_id, permission_group_id, actor_user_id, action, source, source_request_id)
			VALUES (?, ?, ?, ?, 'dormitory_access_request', ?)`, userID, groupID, actorUserID, action, sourceRequestID).Error
	})
	if err != nil {
		return false, fmt.Errorf("add user %d to permission group %d: %w", userID, groupID, err)
	}
	return added, nil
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

func (s *UserStorage) UserSearch(ctx context.Context, query string, limit int, role enum.UserRole) ([]models.User, error) {
	query = strings.TrimSpace(query)
	if len([]rune(query)) < 2 && role == enum.UserRole_USER_ROLE_UNSPECIFIED {
		return []models.User{}, nil
	}
	if limit < 1 || limit > 50 {
		limit = 20
	}
	var users []models.User
	db := s.userQuery(ctx)
	for _, token := range strings.Fields(query) {
		pattern := "%" + token + "%"
		db = db.Where("(users.last_name ILIKE ? OR users.first_name ILIKE ? OR users.patronymic ILIKE ? OR users.email ILIKE ? OR users.phone ILIKE ? OR EXISTS (SELECT 1 FROM students WHERE students.user_id = users.id AND (students.group ILIKE ? OR students.record_book ILIKE ?)))", pattern, pattern, pattern, pattern, pattern, pattern, pattern)
	}
	if role != enum.UserRole_USER_ROLE_UNSPECIFIED {
		db = db.Joins("JOIN user_roles AS filtered_roles ON filtered_roles.user_id = users.id").Where("filtered_roles.role = ?", role)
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

func (s *UserStorage) UserEmailExists(ctx context.Context, email string) (bool, error) {
	var count int64
	if err := s.db.WithContext(ctx).Model(&models.User{}).Where("LOWER(email) = LOWER(?)", email).Count(&count).Error; err != nil {
		return false, fmt.Errorf("check user email: %w", err)
	}
	return count > 0, nil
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
		return s.userQueryWith(tx).First(&user, "users.id = ?", id).Error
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
		return s.userQueryWith(tx).First(&user, "users.id = ?", id).Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("set permissions for user %d: %w", id, err)
	}
	return &user, nil
}

func (s *UserStorage) PermissionGroupsFetch(ctx context.Context) ([]models.PermissionGroup, error) {
	var groups []models.PermissionGroup
	err := s.db.WithContext(ctx).Preload("Permissions").Order("name, id").Find(&groups).Error
	if err != nil {
		return nil, fmt.Errorf("fetch permission groups: %w", err)
	}
	return groups, nil
}

func (s *UserStorage) PermissionGroupSave(ctx context.Context, group *models.PermissionGroup, permissions []enum.UserPermission) (*models.PermissionGroup, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if group.ID == 0 {
			if err := tx.Create(group).Error; err != nil {
				return err
			}
		} else {
			result := tx.Model(&models.PermissionGroup{}).Where("id = ?", group.ID).Updates(map[string]any{"name": group.Name, "description": group.Description})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return utils.ErrPermissionGroupNotFound
			}
			if err := tx.Where("permission_group_id = ?", group.ID).Delete(&models.PermissionGroupPermission{}).Error; err != nil {
				return err
			}
		}
		rows := make([]models.PermissionGroupPermission, 0, len(permissions))
		for _, permission := range permissions {
			rows = append(rows, models.PermissionGroupPermission{PermissionGroupID: group.ID, Permission: permission})
		}
		if len(rows) > 0 {
			if err := tx.Create(&rows).Error; err != nil {
				return err
			}
		}
		return tx.Preload("Permissions").First(group, "id = ?", group.ID).Error
	})
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, utils.ErrPermissionGroupNotFound
		}
		if errors.Is(err, gorm.ErrDuplicatedKey) || strings.Contains(strings.ToLower(err.Error()), "duplicate key") || strings.Contains(strings.ToLower(err.Error()), "unique constraint") {
			return nil, utils.ErrPermissionGroupAlreadyExists
		}
		return nil, fmt.Errorf("save permission group: %w", err)
	}
	return group, nil
}

func (s *UserStorage) PermissionGroupDelete(ctx context.Context, id int64) error {
	var assigned int64
	if err := s.db.WithContext(ctx).Model(&models.UserPermissionGroup{}).Where("permission_group_id = ?", id).Count(&assigned).Error; err != nil {
		return fmt.Errorf("check permission group assignments: %w", err)
	}
	if assigned > 0 {
		return utils.ErrPermissionGroupAssigned
	}
	result := s.db.WithContext(ctx).Delete(&models.PermissionGroup{}, id)
	if result.Error != nil {
		return fmt.Errorf("delete permission group: %w", result.Error)
	}
	if result.RowsAffected == 0 {
		return utils.ErrPermissionGroupNotFound
	}
	return nil
}

func (s *UserStorage) UserPermissionGroupsSet(ctx context.Context, userID, actorUserID int64, groupIDs []int64, clearDirectPermissions bool) (*models.User, error) {
	var user models.User
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var target models.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").First(&target, "id = ?", userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return utils.ErrUserNotFound
			}
			return err
		}
		var currentGroupIDs []int64
		if err := tx.Model(&models.UserPermissionGroup{}).Where("user_id = ?", userID).Pluck("permission_group_id", &currentGroupIDs).Error; err != nil {
			return err
		}
		if len(groupIDs) > 0 {
			var count int64
			if err := tx.Model(&models.PermissionGroup{}).Where("id IN ?", groupIDs).Count(&count).Error; err != nil {
				return err
			}
			if count != int64(len(groupIDs)) {
				return utils.ErrPermissionGroupNotFound
			}
		}
		if err := tx.Where("user_id = ?", userID).Delete(&models.UserPermissionGroup{}).Error; err != nil {
			return err
		}
		if clearDirectPermissions {
			if err := tx.Where("user_id = ?", userID).Delete(&models.UserPermissionRecord{}).Error; err != nil {
				return err
			}
		}
		for _, groupID := range groupIDs {
			if err := tx.Create(&models.UserPermissionGroup{UserID: userID, PermissionGroupID: groupID}).Error; err != nil {
				return err
			}
		}
		current := make(map[int64]struct{}, len(currentGroupIDs))
		for _, groupID := range currentGroupIDs {
			current[groupID] = struct{}{}
		}
		desired := make(map[int64]struct{}, len(groupIDs))
		for _, groupID := range groupIDs {
			desired[groupID] = struct{}{}
			if _, existed := current[groupID]; existed {
				continue
			}
			if err := tx.Exec(`INSERT INTO permission_group_membership_events
				(user_id, permission_group_id, actor_user_id, action, source)
				VALUES (?, ?, ?, 'added', 'mdm_admin_user_edit')`, userID, groupID, actorUserID).Error; err != nil {
				return err
			}
		}
		for _, groupID := range currentGroupIDs {
			if _, retained := desired[groupID]; retained {
				continue
			}
			if err := tx.Exec(`INSERT INTO permission_group_membership_events
				(user_id, permission_group_id, actor_user_id, action, source)
				VALUES (?, ?, ?, 'removed', 'mdm_admin_user_edit')`, userID, groupID, actorUserID).Error; err != nil {
				return err
			}
		}
		return s.userQueryWith(tx).First(&user, "users.id = ?", userID).Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("set permission groups for user %d: %w", userID, err)
	}
	return &user, nil
}

func (s *UserStorage) userQuery(ctx context.Context) *gorm.DB {
	return s.userQueryWith(s.db.WithContext(ctx))
}

func (s *UserStorage) userQueryWith(db *gorm.DB) *gorm.DB {
	return db.Preload("Roles").Preload("Permissions").Preload("PermissionGroups.Permissions")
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
