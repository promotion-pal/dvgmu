package app

import (
	"log/slog"
	"strings"
	"testing"

	"dvgmu/auth/internal/config"
)

func TestNewRejectsMockAuthenticatorInProduction(t *testing.T) {
	_, err := New(config.Config{
		RuntimeEnv: "production",
		Provider:   "auth-test-db",
		ADFSMode:   "mock",
	}, slog.Default())
	if err == nil || !strings.Contains(err.Error(), "forbidden in production") {
		t.Fatalf("New error = %v, want production mock rejection", err)
	}
}

func TestNewRequiresHTTPSForProductionADFS(t *testing.T) {
	_, err := New(config.Config{
		RuntimeEnv:       "production",
		Provider:         "auth-test-db",
		ADFSMode:         "ws-trust",
		ADFSWSTrustURL:   "http://adfs.example.test/adfs/services/trust/13/usernamemixed",
		ADFSRelyingParty: "urn:fesmu:staff",
	}, slog.Default())
	if err == nil || !strings.Contains(err.Error(), "HTTPS URL") {
		t.Fatalf("New error = %v, want HTTPS requirement", err)
	}
}
