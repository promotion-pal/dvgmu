package utils

import "errors"

var (
	ErrJWTSecretTooShort           = errors.New("JWT_SECRET must contain at least 32 bytes")
	ErrGatewaySharedSecretTooShort = errors.New("GATEWAY_SHARED_SECRET must contain at least 32 bytes")
	ErrJWTIssuerRequired           = errors.New("JWT_ISSUER is required")
	ErrInvalidUpstreamURL          = errors.New("invalid upstream URL")
)
