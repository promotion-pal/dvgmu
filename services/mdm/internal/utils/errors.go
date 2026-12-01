package utils

import "errors"

var (
	ErrUserNotFound                  = errors.New("user not found")
	ErrUserAlreadyExists             = errors.New("user already exists")
	ErrInvalidUser                   = errors.New("invalid user")
	ErrInvalidRole                   = errors.New("invalid user role")
	ErrInvalidPermission             = errors.New("invalid user permission")
	ErrPermissionGroupNotFound       = errors.New("permission group not found")
	ErrPermissionGroupAlreadyExists  = errors.New("permission group already exists")
	ErrPermissionGroupAssigned       = errors.New("permission group is assigned to users")
	ErrStudentNotFound               = errors.New("student not found")
	ErrUserIDRequired                = errors.New("user_id is required")
	ErrGatewayIdentityRequired       = errors.New("trusted gateway identity required")
	ErrAuthenticatedIdentityRequired = errors.New("authenticated identity required")
	ErrUserAccessDenied              = errors.New("not allowed to access this user")
)
