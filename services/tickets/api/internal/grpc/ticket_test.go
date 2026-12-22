package grpc

import (
	"log/slog"
	"os"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tickets"
	"dvgmu/tickets/internal/service"
	"dvgmu/tickets/internal/storage"
	"fesmu/contract/tickets/enum"
	pb "fesmu/contract/tickets/service"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestInvalidTicketStatus(t *testing.T) {
	for _, status := range []enum.TicketStatus{enum.TicketStatus_TICKET_STATUS_UNKNOWN, -1, 999} {
		_, err := (&TicketBuildController{}).TicketBuildChangeStatus(t.Context(), connect.NewRequest(&pb.TicketBuildChangeStatusRequest{Id: 1, NewStatus: status}))
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("building status %d: %v", status, err)
		}
		_, err = (&TicketDormitoryController{}).TicketDormitoryChangeStatus(t.Context(), connect.NewRequest(&pb.TicketDormitoryChangeStatusRequest{Id: 1, NewStatus: status}))
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("dormitory status %d: %v", status, err)
		}
	}
}

func TestNewTicketsAwaitReview(t *testing.T) {
	dsn := os.Getenv("TICKETS_TEST_DSN")
	if dsn == "" {
		t.Skip("set TICKETS_TEST_DSN to a test PostgreSQL database")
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
	raw, err := tickets.MigrationsFS.ReadFile("db/migrations/ticket/00001_create_ticket_tables.sql")
	if err != nil {
		t.Fatal(err)
	}
	up, _, _ := strings.Cut(string(raw), "-- +goose Down")
	if err := tx.Exec("SET LOCAL search_path TO pg_temp; " + up).Error; err != nil {
		t.Fatal(err)
	}

	ctx := t.Context()
	pending := enum.TicketStatus_TICKET_STATUS_PENDING
	build := NewTicketBuildController(service.NewTicketBuildService(storage.TicketBuildStorageNew(tx, slog.Default())))
	b, err := build.TicketBuildCreate(ctx, connect.NewRequest(&pb.TicketBuildCreateRequest{UserId: 1}))
	if err != nil {
		t.Fatal(err)
	}
	buildings, err := build.TicketBuildFetch(ctx, connect.NewRequest(&pb.TicketBuildFetchRequest{Status: &pending}))
	if err != nil || len(buildings.Msg.Tickets) != 1 || buildings.Msg.Tickets[0].Id != b.Msg.Id {
		t.Fatalf("pending building tickets: %v, %v", buildings, err)
	}

	dorm := NewTicketDormitoryController(service.NewTicketDormitoryService(storage.TicketDormitoryStorageNew(tx, slog.Default())))
	d, err := dorm.TicketDormitoryCreate(ctx, connect.NewRequest(&pb.TicketDormitoryCreateRequest{UserId: 1}))
	if err != nil {
		t.Fatal(err)
	}
	dorms, err := dorm.TicketDormitoryFetch(ctx, connect.NewRequest(&pb.TicketDormitoryFetchRequest{Status: &pending}))
	if err != nil || len(dorms.Msg.Tickets) != 1 || dorms.Msg.Tickets[0].Id != d.Msg.Id {
		t.Fatalf("pending dormitory tickets: %v, %v", dorms, err)
	}
}
