package models

import (
	"net/mail"
	"sort"
	"strings"
	"time"

	"dvgmu/mdm/internal/utils"
	entity "fesmu/contract/mdm/entity"
	enum "fesmu/contract/mdm/enum"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type User struct {
	ID               int64           `gorm:"primaryKey;autoIncrement"`
	UUID             string          `gorm:"type:uuid;not null;uniqueIndex;default:gen_random_uuid()"`
	ADObjectID       *string         `gorm:"column:ad_object_id;type:uuid;uniqueIndex"`
	FirstName        string          `gorm:"size:255;not null"`
	LastName         string          `gorm:"size:255;not null"`
	Patronymic       string          `gorm:"size:255;not null;default:''"`
	Email            string          `gorm:"size:255;not null;default:''"`
	Phone            *string         `gorm:"size:32"`
	Status           enum.UserStatus `gorm:"type:smallint;not null;default:1"`
	Birthday         *time.Time      `gorm:"type:timestamptz"`
	CreatedAt        time.Time
	UpdatedAt        time.Time
	Roles            []UserRole             `gorm:"foreignKey:UserID"`
	Permissions      []UserPermissionRecord `gorm:"foreignKey:UserID"`
	PermissionGroups []PermissionGroup      `gorm:"many2many:user_permission_groups;joinForeignKey:UserID;joinReferences:PermissionGroupID;constraint:OnDelete:CASCADE"`
}

func (User) TableName() string { return "users" }

type UserRole struct {
	UserID int64         `gorm:"primaryKey;column:user_id"`
	Role   enum.UserRole `gorm:"primaryKey;type:smallint;column:role"`
}

func (UserRole) TableName() string { return "user_roles" }

type UserPermissionRecord struct {
	UserID     int64               `gorm:"primaryKey;column:user_id"`
	Permission enum.UserPermission `gorm:"primaryKey;type:smallint;column:permission"`
}

func (UserPermissionRecord) TableName() string { return "user_permissions" }

func (u *User) ToProto() *entity.User {
	user := &entity.User{
		Id:         u.ID,
		Uuid:       u.UUID,
		AdObjectId: u.ADObjectID,
		FirstName:  u.FirstName,
		LastName:   u.LastName,
		Email:      u.Email,
		Status:     u.Status,
		CreatedAt:  timestamppb.New(u.CreatedAt),
		UpdatedAt:  timestamppb.New(u.UpdatedAt),
		Roles:      make([]enum.UserRole, 0, len(u.Roles)),
		Permission: &entity.UserPermission{UserUuid: u.UUID, Permissions: u.EffectivePermissions(), Groups: u.PermissionGroupsToProto(), DirectPermissions: u.DirectPermissions()},
	}
	for _, role := range u.Roles {
		user.Roles = append(user.Roles, role.Role)
	}
	if u.Patronymic != "" {
		user.Patronymic = &u.Patronymic
	}
	if u.Phone != nil {
		user.Phone = u.Phone
	}
	if u.Birthday != nil {
		user.Birthday = timestamppb.New(*u.Birthday)
	}
	return user
}

func (u *User) EffectivePermissions() []enum.UserPermission {
	for _, role := range u.Roles {
		if role.Role == enum.UserRole_USER_ROLE_ADMIN {
			permissions := make([]enum.UserPermission, 0, len(enum.UserPermission_name)-1)
			for value := range enum.UserPermission_name {
				permission := enum.UserPermission(value)
				if permission != enum.UserPermission_USER_PERMISSION_UNSPECIFIED {
					permissions = append(permissions, permission)
				}
			}
			sort.Slice(permissions, func(i, j int) bool { return permissions[i] < permissions[j] })
			return permissions
		}
	}

	permissions := make([]enum.UserPermission, 0, len(u.Permissions)+len(u.PermissionGroups)+1)
	if hasStudentRole(u.Roles) {
		permissions = append(permissions, enum.UserPermission_USER_PERMISSION_DORMITORY_REGISTER)
	}
	for _, permission := range u.Permissions {
		if permission.Permission != enum.UserPermission_USER_PERMISSION_DORMITORY_REGISTER {
			permissions = append(permissions, permission.Permission)
		}
	}
	for _, group := range u.PermissionGroups {
		for _, permission := range group.Permissions {
			permissions = append(permissions, permission.Permission)
		}
	}
	permissions, _ = NormalizePermissions(permissions)
	return permissions
}

func (u *User) DirectPermissions() []enum.UserPermission {
	permissions := make([]enum.UserPermission, 0, len(u.Permissions))
	for _, permission := range u.Permissions {
		permissions = append(permissions, permission.Permission)
	}
	permissions, _ = NormalizePermissions(permissions)
	return permissions
}

func (u *User) PermissionGroupsToProto() []*entity.PermissionGroup {
	groups := make([]*entity.PermissionGroup, 0, len(u.PermissionGroups))
	for _, group := range u.PermissionGroups {
		permissions := make([]enum.UserPermission, 0, len(group.Permissions))
		for _, permission := range group.Permissions {
			permissions = append(permissions, permission.Permission)
		}
		permissions, _ = NormalizePermissions(permissions)
		groups = append(groups, &entity.PermissionGroup{Id: group.ID, Name: group.Name, Description: group.Description, Permissions: permissions})
	}
	sort.Slice(groups, func(i, j int) bool { return groups[i].Name < groups[j].Name })
	return groups
}

type PermissionGroup struct {
	ID          int64                       `gorm:"primaryKey;autoIncrement"`
	Name        string                      `gorm:"size:160;not null;uniqueIndex"`
	Description string                      `gorm:"size:500;not null;default:''"`
	Permissions []PermissionGroupPermission `gorm:"foreignKey:PermissionGroupID;constraint:OnDelete:CASCADE"`
}

func (PermissionGroup) TableName() string { return "permission_groups" }

func (g *PermissionGroup) ToProto() *entity.PermissionGroup {
	permissions := make([]enum.UserPermission, 0, len(g.Permissions))
	for _, permission := range g.Permissions {
		permissions = append(permissions, permission.Permission)
	}
	permissions, _ = NormalizePermissions(permissions)
	return &entity.PermissionGroup{Id: g.ID, Name: g.Name, Description: g.Description, Permissions: permissions}
}

type PermissionGroupPermission struct {
	PermissionGroupID int64               `gorm:"primaryKey;column:permission_group_id"`
	Permission        enum.UserPermission `gorm:"primaryKey;type:smallint;column:permission"`
}

func (PermissionGroupPermission) TableName() string { return "permission_group_permissions" }

type UserPermissionGroup struct {
	UserID            int64 `gorm:"primaryKey;column:user_id"`
	PermissionGroupID int64 `gorm:"primaryKey;column:permission_group_id"`
}

func (UserPermissionGroup) TableName() string { return "user_permission_groups" }

func hasStudentRole(roles []UserRole) bool {
	for _, role := range roles {
		if role.Role == enum.UserRole_USER_ROLE_STUDENT {
			return true
		}
	}
	return false
}

func NormalizeRoles(roles []enum.UserRole) ([]enum.UserRole, error) {
	seen := make(map[enum.UserRole]struct{}, len(roles))
	normalized := make([]enum.UserRole, 0, len(roles))
	for _, role := range roles {
		if role != enum.UserRole_USER_ROLE_STUDENT && role != enum.UserRole_USER_ROLE_EMPLOYEE && role != enum.UserRole_USER_ROLE_ADMIN {
			return nil, utils.ErrInvalidRole
		}
		if _, ok := seen[role]; ok {
			continue
		}
		seen[role] = struct{}{}
		normalized = append(normalized, role)
	}
	return normalized, nil
}

func NormalizePermissions(permissions []enum.UserPermission) ([]enum.UserPermission, error) {
	seen := make(map[enum.UserPermission]struct{}, len(permissions))
	normalized := make([]enum.UserPermission, 0, len(permissions))
	for _, permission := range permissions {
		if permission == enum.UserPermission_USER_PERMISSION_UNSPECIFIED {
			return nil, utils.ErrInvalidPermission
		}
		if _, ok := enum.UserPermission_name[int32(permission)]; !ok {
			return nil, utils.ErrInvalidPermission
		}
		if _, ok := seen[permission]; ok {
			continue
		}
		seen[permission] = struct{}{}
		normalized = append(normalized, permission)
	}
	sort.Slice(normalized, func(i, j int) bool { return normalized[i] < normalized[j] })
	return normalized, nil
}

type UserCreateParams struct {
	FirstName  string
	LastName   string
	Patronymic string
	Email      string
	Phone      *string
	Birthday   *time.Time
}

func NewUser(params UserCreateParams) (*User, error) {
	user := &User{
		FirstName:  strings.TrimSpace(params.FirstName),
		LastName:   strings.TrimSpace(params.LastName),
		Patronymic: strings.TrimSpace(params.Patronymic),
		Email:      strings.ToLower(strings.TrimSpace(params.Email)),
		Phone:      normalizeOptionalString(params.Phone),
		Birthday:   params.Birthday,
		Status:     enum.UserStatus_USER_STATUS_ACTIVE,
	}
	if err := user.Validate(); err != nil {
		return nil, err
	}
	return user, nil
}

func (u *User) Validate() error {
	if u.FirstName == "" || u.LastName == "" {
		return utils.ErrInvalidUser
	}
	if u.Email != "" {
		address, err := mail.ParseAddress(u.Email)
		if err != nil || address.Address != u.Email {
			return utils.ErrInvalidUser
		}
	}
	if u.Status != enum.UserStatus_USER_STATUS_ACTIVE && u.Status != enum.UserStatus_USER_STATUS_INACTIVE {
		return utils.ErrInvalidUser
	}
	return nil
}

func normalizeOptionalString(value *string) *string {
	if value == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*value)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}
