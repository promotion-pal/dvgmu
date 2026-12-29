package utils

import "errors"

var (
	ErrIdentityNotFound          = errors.New("auth identity not found")
	ErrInvalidCurrentPassword    = errors.New("current password is incorrect")
	ErrJWTSecretTooShort         = errors.New("JWT_SECRET must contain at least 32 bytes")
	ErrAuthDependenciesRequired  = errors.New("JWT issuer, token lifetime, identity provider, identity mapper and MDM client are required")
	ErrUnsupportedIdentityIssuer = errors.New("identity issuer is not supported by Auth DB mapper")
	ErrActivationRateLimited     = errors.New("student activation request rate limited")
)
