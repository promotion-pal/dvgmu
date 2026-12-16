package storage

import (
	"errors"
	"slices"
	"testing"
	"time"

	"dvgmu/api/internal/domain/models"
)

func TestPermissionExceptionAndLegacySet(t *testing.T) {
	ctx := t.Context()
	users := UserStorageNew(testDB(t))
	user := &models.User{FirstName: "Тест", LastName: "Доступов", Email: "exception@fesmu.local"}
	id, err := users.UserCreate(ctx, user)
	if err != nil {
		t.Fatal(err)
	}
	expires := time.Now().UTC().Truncate(time.Microsecond).Add(-time.Hour)
	admin := "07a7c7aa-c324-485c-a98f-35df6fc07803"
	grant := models.UserPermission{UserID: id, Permission: "library.post", Reason: "Замещение", GrantedBy: &admin, ExpiresAt: &expires}
	if err := users.UserPermissionExceptionSave(ctx, &grant); err != nil {
		t.Fatal(err)
	}
	if grant.PermissionID <= 0 || grant.CreatedAt.IsZero() {
		t.Fatalf("missing generated fields: %+v", grant)
	}
	if err := users.UserPermissionsSet(ctx, id, []string{"library.post", "inventory.post"}); err != nil {
		t.Fatal(err)
	}
	loaded, err := users.UserByUUID(ctx, user.UUID)
	if err != nil {
		t.Fatal(err)
	}
	if got := loaded.EffectivePermissions(); !slices.Equal(got, []string{"inventory.post"}) {
		t.Fatalf("legacy set revived expired grant: %v", got)
	}
	grants, err := users.UserPermissionExceptionsFetch(ctx)
	if err != nil || len(grants) != 2 || grants[0].Reason == "" {
		t.Fatalf("exceptions: %+v, %v", grants, err)
	}
	old := grants[1]
	if old.PermissionID != grant.PermissionID || old.Reason != grant.Reason || old.GrantedBy == nil || *old.GrantedBy != admin || old.ExpiresAt == nil || !old.ExpiresAt.Equal(expires) || !old.CreatedAt.Equal(grant.CreatedAt) {
		t.Fatalf("legacy call overwrote metadata: %+v", old)
	}
	grant.ExpiresAt = nil
	grant.Reason = "Постоянное назначение"
	if err := users.UserPermissionExceptionSave(ctx, &grant); err != nil || grant.PermissionID != old.PermissionID || grant.ExpiresAt != nil {
		t.Fatalf("update: %+v, %v", grant, err)
	}
	if err := users.UserPermissionExceptionDelete(ctx, grant.PermissionID); err != nil {
		t.Fatal(err)
	}
	if err := users.UserPermissionExceptionDelete(ctx, grant.PermissionID); !errors.Is(err, models.ErrPermissionExceptionNotFound) {
		t.Fatalf("second revoke: %v", err)
	}
	grant.UserID = -1
	if err := users.UserPermissionExceptionSave(ctx, &grant); !errors.Is(err, models.ErrUserNotFound) {
		t.Fatalf("unknown user: %v", err)
	}
}
