package utils

import "errors"

var (
	ErrIdentityNotFound = errors.New("auth identity not found")
	ErrJWTSecretTooShort = errors.New("JWT_SECRET must contain at least 32 bytes")
	ErrAuthDependenciesRequired = errors.New("JWT issuer, token lifetime, identity provider, identity mapper and MDM client are required")
	ErrUnsupportedIdentityIssuer = errors.New("identity issuer is not supported by Auth DB mapper")
)
