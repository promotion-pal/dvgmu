package storage

import (
	"testing"
	"time"

	"dvgmu/api/internal/domain/models"
	"fesmu/contract/mdm/enum"
)

func TestProfileEditPreservesInactiveStatusAndCreationTime(t *testing.T) {
	store := UserStorageNew(testDB(t))
	created := time.Date(2025, 1, 2, 0, 0, 0, 0, time.UTC)
	user := &models.User{LastName: "Тест", FirstName: "Анна", CreatedAt: created, Status: enum.UserStatus_USER_STATUS_INACTIVE}
	id, err := store.UserCreate(t.Context(), user)
	if err != nil {
		t.Fatal(err)
	}
	edit, err := models.NewUser(models.UserCreateParams{LastName: "Проверка", FirstName: "Анна"})
	if err != nil {
		t.Fatal(err)
	}
	edit.ID = id
	if err := store.UserUpdate(t.Context(), edit); err != nil {
		t.Fatal(err)
	}
	got, err := store.UserByID(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	if got.LastName != edit.LastName || got.Status != enum.UserStatus_USER_STATUS_INACTIVE || !got.CreatedAt.Equal(created) {
		t.Fatalf("unexpected profile after edit: %q, %v, %v", got.LastName, got.Status, got.CreatedAt)
	}
}
