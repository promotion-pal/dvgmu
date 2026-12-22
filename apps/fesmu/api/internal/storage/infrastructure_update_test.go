package storage

import (
	"os"
	"testing"
	"time"

	"dvgmu/api/internal/domain/models"
	enum "fesmu/contract/fesmu/enum/v1"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestInfrastructureEditClearsFieldsAndPreservesMetadata(t *testing.T) {
	dsn := os.Getenv("INFRASTRUCTURE_TEST_DSN")
	if dsn == "" {
		t.Skip("set INFRASTRUCTURE_TEST_DSN to a test PostgreSQL database")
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
	if err := tx.Exec("SET LOCAL search_path TO pg_temp").Error; err != nil {
		t.Fatal(err)
	}
	if err := tx.Migrator().CreateTable(&models.Infrastructure{}); err != nil {
		t.Fatal(err)
	}
	store := InfrastructureStorageNew(tx)
	created := time.Date(2025, 1, 2, 0, 0, 0, 0, time.UTC)
	item := &models.Infrastructure{
		Title: "Офис", Description: "Старое", Floor: 2, Room: 210,
		Location: enum.LocationCommonType_LOCATION_COMMON_TYPE_OFFICE, CreatedAt: created,
	}
	id, err := store.InfrastructureCreate(t.Context(), item)
	if err != nil {
		t.Fatal(err)
	}
	edit, err := models.NewInfrastructure(models.InfrastructureCreateParams{Title: "Кабинет"})
	if err != nil {
		t.Fatal(err)
	}
	edit.ID = id
	if err := store.InfrastructureUpdate(t.Context(), edit); err != nil {
		t.Fatal(err)
	}
	got, err := store.InfrastructureByID(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != edit.Title || got.Description != "" || got.Floor != 0 || got.Room != 0 ||
		got.Location != item.Location || !got.CreatedAt.Equal(created) {
		t.Fatalf("unexpected record after edit: %+v", got)
	}
}
