// Package interservice provides the shared transport and metadata conventions
// used by generated Connect clients for service-to-service RPC calls.
package interservice

import (
	"net/http"
	"strconv"
	"time"

	"connectrpc.com/connect"
)

// NewHTTPClient creates the HTTP transport used by generated service clients.
func NewHTTPClient(timeout time.Duration) *http.Client {
	// Internal services use cleartext HTTP/2 for gRPC. Without an explicit
	// protocol the standard transport sends HTTP/1.1 to http:// endpoints.
	protocols := new(http.Protocols)
	protocols.SetHTTP2(true)
	protocols.SetUnencryptedHTTP2(true)
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Protocols = protocols
	return &http.Client{Transport: transport, Timeout: timeout}
}

// GRPCOption configures generated Connect clients to use gRPC with Protobuf.
func GRPCOption() connect.ClientOption {
	return connect.WithGRPC()
}

// SetInternalServiceToken attaches the service credential used for trusted
// internal operations.
func SetInternalServiceToken(header interface{ Set(string, string) }, token string) {
	header.Set("X-Internal-Service-Token", token)
}

// SetInternalServiceIdentity attaches the internal credential and, when
// provided, the user ID associated with the requested profile.
func SetInternalServiceIdentity(header interface{ Set(string, string) }, token string, userID int64) {
	SetInternalServiceToken(header, token)
	if userID > 0 {
		header.Set("X-Authenticated-User-ID", strconv.FormatInt(userID, 10))
	}
}

// SetGatewayIdentity attaches the gateway credential and acting user ID.
func SetGatewayIdentity(header interface{ Set(string, string) }, secret string, userID int64) {
	header.Set("X-Gateway-Secret", secret)
	header.Set("X-Authenticated-User-ID", strconv.FormatInt(userID, 10))
}

// SetGatewayAdminIdentity attaches gateway identity for an administrator.
func SetGatewayAdminIdentity(header interface{ Set(string, string) }, secret string, actorID int64) {
	SetGatewayIdentity(header, secret, actorID)
	header.Set("X-Authenticated-Roles", "USER_ROLE_ADMIN")
}

// SetGatewayPermission attaches the permission context used by scoped RPCs.
func SetGatewayPermission(header interface{ Set(string, string) }, permission string) {
	header.Set("X-Authenticated-Permissions", permission)
}
