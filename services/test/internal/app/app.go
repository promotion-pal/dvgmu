package app

import (
	"log/slog"
	"net/http"

	"connectrpc.com/connect"
	"dvgmu/test"
	grpcapp "dvgmu/test/internal/app/grpc"
	fileclient "dvgmu/test/internal/clients/file"
	mdmclient "dvgmu/test/internal/clients/mdm"
	"dvgmu/test/internal/config"
	testgrpc "dvgmu/test/internal/grpc"
	"dvgmu/test/internal/service"
	"dvgmu/test/internal/storage"
	fileconnect "fesmu/contract/file/service/serviceconnect"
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
	goose.SetBaseFS(test.MigrationsFS)
	log.Info("running test database migrations")
	if err := goose.Up(sqlDB, "db/migrations/test"); err != nil {
		panic(err)
	}
	log.Info("test database migrations applied")

	testStorage := storage.NewTestStorage(db)
	mdmRPC := serviceconnect.NewUserServiceClient(&http.Client{Timeout: cfg.GRPC.Timeout}, cfg.MDM.URL)
	permissions := mdmclient.New(mdmRPC, cfg.GatewaySharedSecret, cfg.MDM.InternalServiceToken)
	fileRPC := fileconnect.NewFileServiceClient(&http.Client{Timeout: cfg.GRPC.Timeout}, cfg.FileURL, connect.WithGRPC())
	documents := fileclient.New(fileRPC, cfg.MDM.InternalServiceToken)
	testService := service.NewTestService(testStorage, permissions, log, documents)
	controller := testgrpc.NewTestController(testService, cfg.GatewaySharedSecret)
	return &App{GRPCServer: grpcapp.New(log, controller, cfg.GRPC.Port, cfg.GRPC.AllowedOrigins)}
}
