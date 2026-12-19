package grpc

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	"dvgmu/api/internal/storage"
	enum "fesmu/contract/fesmu/enum/v1"
	pb "fesmu/contract/fesmu/service/v1"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestHallBookingOccupancyPostgres(t *testing.T) {
	dsn := os.Getenv("HALL_TEST_DSN")
	if dsn == "" {
		t.Skip("set HALL_TEST_DSN to an isolated PostgreSQL instance")
	}
	config, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	admin := stdlib.OpenDB(*config)
	t.Cleanup(func() { admin.Close() })
	schema := fmt.Sprintf("hall_test_%d", time.Now().UnixNano())
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec("DROP SCHEMA " + schema + " CASCADE"); err != nil {
			t.Error(err)
		}
	})
	config.RuntimeParams["search_path"] = schema
	pool := stdlib.OpenDB(*config)
	t.Cleanup(func() { pool.Close() })
	db, err := gorm.Open(postgres.New(postgres.Config{Conn: pool}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&models.Hall{}, &models.HallBooking{}); err != nil {
		t.Fatal(err)
	}
	hall := models.Hall{Name: "Тестовый зал", Tone: "sky"}
	if err := db.Create(&hall).Error; err != nil {
		t.Fatal(err)
	}

	store := storage.HallStorageNew(db)
	h := HallNewController(service.NewHallService(slog.New(slog.NewTextHandler(io.Discard, nil)), store, store))
	create := func(start, end string) (int64, error) {
		request := booking(start, end)
		request.HallId = hall.ID
		response, err := h.HallBookingCreate(ctx, connect.NewRequest(request))
		if err != nil {
			return 0, err
		}
		return response.Msg.GetHallBookingId(), nil
	}

	type result struct {
		id  int64
		err error
	}
	start := make(chan struct{})
	results := make(chan result, 2)
	for range 2 {
		go func() {
			<-start
			id, err := create("09:00", "10:00")
			results <- result{id: id, err: err}
		}()
	}
	close(start)
	var reservedID int64
	var conflicts int
	for range 2 {
		result := <-results
		switch {
		case result.err == nil:
			reservedID = result.id
		case connect.CodeOf(result.err) == connect.CodeAlreadyExists:
			conflicts++
		default:
			t.Fatal(result.err)
		}
	}
	if reservedID == 0 || conflicts != 1 {
		t.Fatalf("expected one reservation and one conflict, got id=%d conflicts=%d", reservedID, conflicts)
	}

	assertPublic := func(wantID int64, wantStatus enum.HallBookingStatus) {
		t.Helper()
		response, err := h.HallBookingPublicFetch(ctx, connect.NewRequest(&pb.HallBookingFetchRequest{
			HallId: hall.ID, DateFrom: "2099-09-01", DateTo: "2099-09-01",
		}))
		if err != nil {
			t.Fatal(err)
		}
		list := response.Msg.GetList()
		if wantID == 0 && len(list) == 0 {
			return
		}
		if len(list) != 1 || list[0].GetId() != wantID || list[0].GetStatus() != wantStatus {
			t.Fatalf("expected occupancy id=%d status=%v, got %v", wantID, wantStatus, list)
		}
	}
	assertPublic(reservedID, enum.HallBookingStatus_HALL_BOOKING_STATUS_PENDING)

	_, err = h.HallBookingStatusUpdate(ctx, connect.NewRequest(&pb.HallBookingStatusUpdateRequest{
		Id: reservedID, Status: enum.HallBookingStatus_HALL_BOOKING_STATUS_REJECTED, ReviewComment: "Отклонено",
	}))
	if err != nil {
		t.Fatal(err)
	}
	assertPublic(0, 0)
	newID, err := create("09:00", "10:00")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.HallBookingStatusUpdate(ctx, connect.NewRequest(&pb.HallBookingStatusUpdateRequest{
		Id: newID, Status: enum.HallBookingStatus_HALL_BOOKING_STATUS_APPROVED,
	})); err != nil {
		t.Fatal(err)
	}
	assertPublic(newID, enum.HallBookingStatus_HALL_BOOKING_STATUS_APPROVED)
	if _, err := create("09:30", "10:30"); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("approved booking must block an overlap, got %v", err)
	}
	if err := db.Model(&models.HallBooking{ID: newID}).Update("status", "").Error; err != nil {
		t.Fatal(err)
	}
	assertPublic(newID, enum.HallBookingStatus_HALL_BOOKING_STATUS_APPROVED)
	if _, err := create("09:30", "10:30"); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("legacy booking must block an overlap, got %v", err)
	}
	if err := db.Model(&models.HallBooking{ID: newID}).Update("status", "CANCELLED").Error; err != nil {
		t.Fatal(err)
	}
	assertPublic(0, 0)
	if _, err := create("09:00", "10:00"); err != nil {
		t.Fatalf("cancelled booking must not block a new request, got %v", err)
	}
	if _, err := create("10:00", "10:01"); err != nil {
		t.Fatalf("adjacent booking must be accepted, got %v", err)
	}
}
