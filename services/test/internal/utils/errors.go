package utils

import "errors"

var (
	ErrGatewayIdentityRequired = errors.New("trusted gateway identity is required")
	ErrUserIDRequired          = errors.New("authenticated user id is required")
	ErrPermissionDenied        = errors.New("test management permission is required")
	ErrStudentProfileRequired  = errors.New("active student profile is required")
	ErrInvalidRecordBook       = errors.New("record book number must contain exactly 7 digits")
	ErrInvalidTest             = errors.New("invalid test")
	ErrBankNotFound            = errors.New("test bank not found")
	ErrBankConflict            = errors.New("test bank was changed; reload it and retry")
	ErrTestNotFound            = errors.New("test not found")
	ErrTestHasSessions         = errors.New("test cannot be changed after a session is issued")
	ErrSessionNotFound         = errors.New("test session not found")
	ErrSessionClosed           = errors.New("test session is closed")
	ErrSessionNotOpen          = errors.New("test session is not open yet")
	ErrSessionNotAssigned      = errors.New("test session is not assigned to the student's group")
	ErrAttemptNotFound         = errors.New("test attempt not found")
	ErrAttemptNotCompleted     = errors.New("only completed attempts can be reset")
	ErrAttemptAlreadyExists    = errors.New("student already has an attempt for this session")
	ErrAttemptCompleted        = errors.New("test attempt is already completed")
	ErrAttemptExpired          = errors.New("test attempt time has expired")
	ErrInvalidAnswer           = errors.New("answer does not belong to this test question")
)
