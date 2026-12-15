package utils

import "errors"

var (
	ErrDutyRoomUnknown         = errors.New("для исправления прошедшего дежурства нужна подтверждённая комната на его дату")
	ErrRegistrationNotFound    = errors.New("registration not found")
	ErrDutyMonthTaken          = errors.New("в общежитии №2 разрешена одна самостоятельная запись в месяц")
	ErrDutyDisabled            = errors.New("заселение и запись на дежурства в общежитии №2 закрыты на время переноса")
	ErrEvictionConfirmation    = errors.New("подтвердите снятие предстоящих дежурств при выселении")
	ErrDutySlotTaken           = errors.New("на этом этаже эта дата уже занята")
	ErrInvalidRegistration     = errors.New("invalid dormitory registration")
	ErrNotNextMonth            = errors.New("дежурство назначается на следующий месяц")
	ErrStudentNotFound         = errors.New("student profile not found in MDM")
	ErrPermissionDenied        = errors.New("permission denied")
	ErrUserIDRequired          = errors.New("authenticated user ID is required")
	ErrGatewayIdentityRequired = errors.New("trusted gateway identity required")
)
