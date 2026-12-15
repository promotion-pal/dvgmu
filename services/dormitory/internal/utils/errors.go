package utils

import "errors"

var (
	ErrRegistrationNotFound    = errors.New("registration not found")
	ErrDutySlotTaken           = errors.New("на этом этаже эта дата уже занята")
	ErrInvalidRegistration     = errors.New("invalid dormitory registration")
	ErrNotNextMonth            = errors.New("дежурство назначается на следующий месяц")
	ErrStudentNotFound         = errors.New("student profile not found in MDM")
	ErrPermissionDenied        = errors.New("permission denied")
	ErrUserIDRequired          = errors.New("authenticated user ID is required")
	ErrGatewayIdentityRequired = errors.New("trusted gateway identity required")
)
