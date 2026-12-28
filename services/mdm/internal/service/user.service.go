package service

import (
	"context"
	"strings"

	"dvgmu/mdm/internal/domain/models"
	"dvgmu/mdm/internal/utils"
	enum "fesmu/contract/mdm/enum"
)

type UserRepository interface {
	UserFetch(context.Context) ([]models.User, error)
	UserByID(context.Context, int64) (*models.User, error)
	UserByUUID(context.Context, string) (*models.User, error)
	UserByIDs(context.Context, []int64) ([]models.User, error)
	PermissionGroupMembersFetch(context.Context, int64) (bool, []string, error)
	UserSearch(context.Context, string, int, enum.UserRole) ([]models.User, error)
	UserCreate(context.Context, *models.User) error
	UserEmailExists(context.Context, string) (bool, error)
	UserUpdate(context.Context, *models.User) error
	UserRolesSet(context.Context, int64, []models.UserRole) (*models.User, error)
	UserPermissionsSet(context.Context, int64, []models.UserPermissionRecord) (*models.User, error)
	PermissionGroupsFetch(context.Context) ([]models.PermissionGroup, error)
	PermissionGroupSave(context.Context, *models.PermissionGroup, []enum.UserPermission) (*models.PermissionGroup, error)
	PermissionGroupDelete(context.Context, int64) error
	UserPermissionGroupsSet(context.Context, int64, int64, []int64, bool) (*models.User, error)
	PermissionGroupMemberAdd(context.Context, int64, int64, int64, int64) (bool, error)
}

func (s *UserService) PermissionsSet(ctx context.Context, id int64, permissions []enum.UserPermission) (*models.User, error) {
	if id <= 0 {
		return nil, utils.ErrUserNotFound
	}
	permissions, err := models.NormalizePermissions(permissions)
	if err != nil {
		return nil, err
	}
	stored := make([]models.UserPermissionRecord, 0, len(permissions))
	for _, permission := range permissions {
		stored = append(stored, models.UserPermissionRecord{UserID: id, Permission: permission})
	}
	return s.repository.UserPermissionsSet(ctx, id, stored)
}

func (s *UserService) PermissionGroupsFetch(ctx context.Context) ([]models.PermissionGroup, error) {
	return s.repository.PermissionGroupsFetch(ctx)
}

func (s *UserService) PermissionGroupSave(ctx context.Context, id int64, name, description string, permissions []enum.UserPermission) (*models.PermissionGroup, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 160 || len([]rune(description)) > 500 {
		return nil, utils.ErrInvalidUser
	}
	permissions, err := models.NormalizePermissions(permissions)
	if err != nil {
		return nil, err
	}
	group := &models.PermissionGroup{ID: id, Name: name, Description: strings.TrimSpace(description)}
	return s.repository.PermissionGroupSave(ctx, group, permissions)
}

func (s *UserService) PermissionGroupDelete(ctx context.Context, id int64) error {
	if id <= 0 {
		return utils.ErrPermissionGroupNotFound
	}
	return s.repository.PermissionGroupDelete(ctx, id)
}

func (s *UserService) UserPermissionGroupsSet(ctx context.Context, userID, actorUserID int64, groupIDs []int64, clearDirectPermissions bool) (*models.User, error) {
	if userID <= 0 || actorUserID <= 0 {
		return nil, utils.ErrUserNotFound
	}
	seen := make(map[int64]struct{}, len(groupIDs))
	ids := make([]int64, 0, len(groupIDs))
	for _, id := range groupIDs {
		if id <= 0 {
			return nil, utils.ErrPermissionGroupNotFound
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	return s.repository.UserPermissionGroupsSet(ctx, userID, actorUserID, ids, clearDirectPermissions)
}

func (s *UserService) RolesSet(ctx context.Context, id int64, roles []enum.UserRole) (*models.User, error) {
	if id <= 0 {
		return nil, utils.ErrUserNotFound
	}
	roles, err := models.NormalizeRoles(roles)
	if err != nil {
		return nil, err
	}
	stored := make([]models.UserRole, 0, len(roles))
	for _, role := range roles {
		stored = append(stored, models.UserRole{UserID: id, Role: role})
	}
	return s.repository.UserRolesSet(ctx, id, stored)
}

type UserService struct {
	repository UserRepository
}

func NewUserService(repository UserRepository) *UserService {
	return &UserService{repository: repository}
}

func (s *UserService) Fetch(ctx context.Context) ([]models.User, error) {
	return s.repository.UserFetch(ctx)
}

func (s *UserService) FetchByID(ctx context.Context, id int64) (*models.User, error) {
	if id <= 0 {
		return nil, utils.ErrUserNotFound
	}
	return s.repository.UserByID(ctx, id)
}

func (s *UserService) FetchByUUID(ctx context.Context, uuid string) (*models.User, error) {
	if strings.TrimSpace(uuid) == "" {
		return nil, utils.ErrUserNotFound
	}
	return s.repository.UserByUUID(ctx, strings.TrimSpace(uuid))
}

func (s *UserService) PermissionGroupMembersFetch(ctx context.Context, id int64) (bool, []string, error) {
	if id <= 0 {
		return false, nil, nil
	}
	return s.repository.PermissionGroupMembersFetch(ctx, id)
}

func (s *UserService) PermissionGroupMemberAdd(ctx context.Context, userID, groupID, actorUserID, sourceRequestID int64) (bool, error) {
	if userID <= 0 || groupID <= 0 || actorUserID <= 0 || sourceRequestID <= 0 {
		return false, utils.ErrInvalidUser
	}
	return s.repository.PermissionGroupMemberAdd(ctx, userID, groupID, actorUserID, sourceRequestID)
}

func (s *UserService) FetchByIDs(ctx context.Context, ids []int64) ([]models.User, error) {
	return s.repository.UserByIDs(ctx, ids)
}

func (s *UserService) Search(ctx context.Context, query string, limit int, role enum.UserRole) ([]models.User, error) {
	return s.repository.UserSearch(ctx, query, limit, role)
}

func (s *UserService) Create(ctx context.Context, params models.UserCreateParams) (*models.User, error) {
	if strings.TrimSpace(params.FirstName) == "" || strings.TrimSpace(params.LastName) == "" {
		return nil, utils.ErrInvalidUser
	}
	if strings.TrimSpace(params.Email) == "" {
		email, err := utils.GenerateEmail(params.LastName, params.FirstName, params.Patronymic, func(candidate string) (bool, error) {
			return s.repository.UserEmailExists(ctx, candidate)
		})
		if err != nil {
			return nil, err
		}
		params.Email = email
	}
	user, err := models.NewUser(params)
	if err != nil {
		return nil, err
	}
	if err := s.repository.UserCreate(ctx, user); err != nil {
		return nil, err
	}
	return s.repository.UserByID(ctx, user.ID)
}

func (s *UserService) Update(ctx context.Context, id int64, params models.UserCreateParams, status enum.UserStatus) (*models.User, error) {
	if id <= 0 {
		return nil, utils.ErrUserNotFound
	}
	user, err := models.NewUser(params)
	if err != nil {
		return nil, err
	}
	if status != enum.UserStatus_USER_STATUS_ACTIVE && status != enum.UserStatus_USER_STATUS_INACTIVE {
		return nil, utils.ErrInvalidUser
	}
	current, err := s.repository.UserByID(ctx, id)
	if err != nil {
		return nil, err
	}
	user.ID = current.ID
	user.UUID = current.UUID
	user.ADObjectID = current.ADObjectID
	user.CreatedAt = current.CreatedAt
	user.Status = status
	if err := s.repository.UserUpdate(ctx, user); err != nil {
		return nil, err
	}
	return s.repository.UserByID(ctx, id)
}
