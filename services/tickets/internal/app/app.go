package app

import (
	"log/slog"

	"dvgmu/tickets"
	grpcapp "dvgmu/tickets/internal/app/grpc"
	mdmclient "dvgmu/tickets/internal/clients/mdm"
	"dvgmu/tickets/internal/config"
	ticketgrpc "dvgmu/tickets/internal/grpc"
	"dvgmu/tickets/internal/service"
	"dvgmu/tickets/internal/storage"
	"fesmu/contract/interservice"
	"fesmu/contract/mdm/service/serviceconnect"
	"github.com/pressly/goose/v3"
)

type App struct {
	GRPCServer *grpcapp.App
}

func New(log *slog.Logger, cfg *config.Config) *App {
	db, err := storage.New(cfg.Database, log)
	if err != nil {
		panic(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		panic(err)
	}
	if err := goose.SetDialect("postgres"); err != nil {
		panic(err)
	}
	goose.SetBaseFS(tickets.MigrationsFS)
	log.Info("running task database migrations")
	if err := goose.Up(sqlDB, "db/migrations/task"); err != nil {
		panic(err)
	}
	log.Info("task database migrations applied")

	taskStorage := storage.NewTaskStorage(db)
	mdmClient := serviceconnect.NewUserServiceClient(
		interservice.NewHTTPClient(cfg.GRPC.Timeout),
		cfg.MDM.URL,
		interservice.GRPCOption(),
	)
	permissionChecker := mdmclient.New(mdmClient, cfg.GatewaySharedSecret)
	taskService := service.NewTaskService(taskStorage, permissionChecker)
	controller := ticketgrpc.NewTaskController(taskService, cfg.GatewaySharedSecret)
	return &App{GRPCServer: grpcapp.New(log, controller, cfg.GRPC.Port, cfg.GRPC.AllowedOrigins)}
}
