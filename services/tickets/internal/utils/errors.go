package utils

import "errors"

var (
	ErrTitleRequired           = errors.New("title is required")
	ErrPermissionDenied        = errors.New("permission denied")
	ErrUserIDRequired          = errors.New("user id is required")
	ErrGatewayIdentityRequired = errors.New("trusted gateway identity required")
)
