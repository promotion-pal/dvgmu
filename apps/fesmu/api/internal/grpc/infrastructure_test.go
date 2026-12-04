package grpc

import (
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	enum "fesmu/contract/fesmu/enum/v1"
	pb "fesmu/contract/fesmu/service/v1"
	"github.com/google/uuid"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"dvgmu/api/internal/service"
	"dvgmu/api/internal/storage"
)

func TestInfrastructureRoomAndInventory(t *testing.T) {
	dsn := os.Getenv("SCHEDULA_TEST_DSN")
	if dsn == "" {
		t.Skip("SCHEDULA_TEST_DSN not set")
	}
	db, err := gorm.Open(postgres.Open(dsn))
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { pool.Close() })
	tx := db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	t.Cleanup(func() { tx.Rollback() })
	schema := "infra_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if err := tx.Exec("CREATE SCHEMA " + schema + "; SET LOCAL search_path TO " + schema).Error; err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{"20260912063019_init.sql", "20261204120000_inventory_room_index.sql"} {
		sql, err := os.ReadFile("../../migrations/infrastructure/" + file)
		if err != nil {
			t.Fatal(err)
		}
		up, _, _ := strings.Cut(string(sql), "-- +goose Down")
		if err := tx.Exec(up).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Exec(`INSERT INTO infrastructures (title,description,floor,room,location,created_at,updated_at)
		VALUES ('Кабинет','Описание',2,214,1,'2026-01-01','2026-01-01');
		INSERT INTO inventories (title,inventory_number,infrastructure_id) VALUES ('A','001',1),('B','002',2)`).Error; err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	inv := storage.InventoryStorageNew(tx)
	list := InventoryNewController(service.NewInventoryService(slog.Default(), inv, inv))
	for _, tc := range []struct {
		id    *int64
		count int
	}{{nil, 2}, {new(int64(1)), 1}, {new(int64(3)), 0}} {
		res, err := list.InventoryFetch(ctx, connect.NewRequest(&pb.InventoryFetchRequest{InfrastructureId: tc.id}))
		if err != nil || len(res.Msg.List) != tc.count || tc.id != nil && tc.count == 1 && res.Msg.List[0].InventoryNumber != "001" {
			t.Fatalf("inventory: %v, %v", res, err)
		}
	}
	rooms := storage.InfrastructureStorageNew(tx)
	h := InfrastructureNewController(service.NewInfrastructureService(slog.Default(), rooms, rooms))
	for _, location := range []*enum.LocationCommonType{nil, new(enum.LocationCommonType_LOCATION_COMMON_TYPE_CLASSROOM), new(enum.LocationCommonType_LOCATION_COMMON_TYPE_UNSPECIFIED)} {
		if _, err := h.InfrastructureUpdate(ctx, connect.NewRequest(&pb.InfrastructureUpdateRequest{Id: 1, Title: "Обновлено", Location: location})); err != nil {
			t.Fatal(err)
		}
		got, err := rooms.InfrastructureByID(ctx, 1)
		want := enum.LocationCommonType(1)
		if location != nil {
			want = *location
		}
		if err != nil || got.Location != want || got.Description != "Описание" || got.Room != 214 || !got.UpdatedAt.After(got.CreatedAt) || got.CreatedAt.Year() != 2026 || got.CreatedAt.Month() != time.January {
			t.Fatalf("room after update: %v, %v", got, err)
		}
	}
}
