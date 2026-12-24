package grpc

import (
	"log/slog"
	"os"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/storage"
	enum "fesmu/contract/fesmu/enum/v1"
	pb "fesmu/contract/fesmu/service/v1"
)

const staffRole = enum.UserRole_USER_ROLE_STAFF

func TestPortalPreferencesAccess(t *testing.T) {
	h := &UserHandler{}
	msg := &pb.PortalPreferencesRequest{Role: staffRole, ExpectedUuid: "other"}
	if _, err := h.PortalPreferences(t.Context(), connect.NewRequest(msg)); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatal(err)
	}
	ctx := auth.WithUser(t.Context(), &auth.User{UUID: "mine", Roles: []string{auth.RoleStaff}})
	check := func(code connect.Code) {
		t.Helper()
		if _, err := h.PortalPreferences(ctx, connect.NewRequest(msg)); connect.CodeOf(err) != code {
			t.Fatal(err)
		}
	}
	check(connect.CodePermissionDenied)
	msg.ExpectedUuid = "mine"
	msg.Role = enum.UserRole_USER_ROLE_ADMIN
	check(connect.CodePermissionDenied)
	msg.Role = staffRole
	for _, urls := range [][]string{{"/lk/a", "/lk/b", "/lk/c", "/lk/d"}, {"https://example.org"}, {"/lk/a", "/lk/a"}} {
		msg.QuickActions = &pb.PortalLinks{Urls: urls}
		check(connect.CodeInvalidArgument)
	}
}

func TestPortalPreferencesPostgres(t *testing.T) {
	dsn := os.Getenv("PORTAL_TEST_DSN")
	if dsn == "" {
		t.Skip("set PORTAL_TEST_DSN for PostgreSQL")
	}
	db, err := gorm.Open(postgres.Open(dsn))
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	tx := db.Begin()
	defer tx.Rollback()
	migration, err := os.ReadFile("../../migrations/infrastructure/20261224140000_portal_preferences.sql")
	if err != nil {
		t.Fatal(err)
	}
	up, down, _ := strings.Cut(string(migration), "-- +goose Down")
	if err := tx.Exec(strings.Replace(up, "CREATE TABLE", "CREATE TEMP TABLE", 1)).Error; err != nil {
		t.Fatal(err)
	}
	h := UserNewController(nil, slog.Default(), storage.NewPortalPreferences(tx))
	user := &auth.User{UUID: "00000000-0000-4000-8000-000000000001", Roles: []string{auth.RoleStaff, auth.RoleTeacher}}
	call := func(req *pb.PortalPreferencesRequest) *pb.PortalPreferencesResponse {
		t.Helper()
		req.ExpectedUuid = user.UUID
		resp, err := h.PortalPreferences(auth.WithUser(t.Context(), user), connect.NewRequest(req))
		if err != nil {
			t.Fatal(err)
		}
		return resp.Msg
	}
	read := func() *pb.PortalPreferencesResponse { return call(&pb.PortalPreferencesRequest{Role: staffRole}) }
	if read().Favorites != nil {
		t.Fatal("unexpected initial favorites")
	}
	actions := &pb.PortalLinks{Urls: []string{"/lk/library", "/lk/purchases", "/lk/schedula"}}
	call(&pb.PortalPreferencesRequest{Role: staffRole, Favorites: &pb.PortalLinks{}, InitializeOnly: true})
	call(&pb.PortalPreferencesRequest{Role: staffRole, Favorites: actions, QuickActions: actions, InitializeOnly: true})
	saved := read()
	if saved.Favorites == nil || len(saved.Favorites.Urls) != 0 || !slices.Equal(saved.GetQuickActions().GetUrls(), actions.Urls) {
		t.Fatalf("import: %v", saved)
	}
	call(&pb.PortalPreferencesRequest{Role: staffRole, Favorites: actions})
	call(&pb.PortalPreferencesRequest{Role: staffRole, QuickActions: &pb.PortalLinks{}})
	saved = read()
	if !slices.Equal(saved.GetFavorites().GetUrls(), actions.Urls) || saved.QuickActions == nil || len(saved.QuickActions.Urls) != 0 {
		t.Fatalf("reset: %v", saved)
	}
	if call(&pb.PortalPreferencesRequest{Role: enum.UserRole_USER_ROLE_TEACHER}).Favorites != nil {
		t.Fatal("role leak")
	}
	user.UUID = "00000000-0000-4000-8000-000000000002"
	if read().Favorites != nil {
		t.Fatal("user leak")
	}
	if err := tx.Exec(down).Error; err != nil {
		t.Fatal(err)
	}
}
