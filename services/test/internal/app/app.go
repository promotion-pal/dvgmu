package app

import (
	"context"
	"log/slog"

	grpcapp "dvgmu/test/internal/app/grpc"
	fileclient "dvgmu/test/internal/clients/file"
	mdmclient "dvgmu/test/internal/clients/mdm"
	"dvgmu/test/internal/config"
	testgrpc "dvgmu/test/internal/grpc"
	"dvgmu/test/internal/service"
	"dvgmu/test/internal/storage"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	"fesmu/contract/interservice"
	"fesmu/contract/mdm/service/serviceconnect"
)

type App struct {
	GRPCServer       *grpcapp.App
	releaseStoreLock func()
}

func New(log *slog.Logger, cfg *config.Config) *App {
	db, err := storage.New(cfg.Database, log)
	if err != nil {
		panic(err)
	}
	release, err := storage.AcquireStoreLock(context.Background(), db, false)
	if err != nil {
		panic(err)
	}
	if err := storage.MigrateDatabase(db, log); err != nil {
		release()
		panic(err)
	}
	testStorage, err := storage.OpenTestStorage(cfg.Database, db, log)
	if err != nil {
		release()
		panic(err)
	}
	mdmRPC := serviceconnect.NewUserServiceClient(
		interservice.NewHTTPClient(cfg.GRPC.Timeout),
		cfg.MDM.URL,
		interservice.GRPCOption(),
	)
	permissions := mdmclient.New(mdmRPC, cfg.GatewaySharedSecret, cfg.MDM.InternalServiceToken)
	fileRPC := fileconnect.NewFileServiceClient(
		interservice.NewHTTPClient(cfg.GRPC.Timeout),
		cfg.FileURL,
		interservice.GRPCOption(),
	)
	documents := fileclient.New(fileRPC, cfg.MDM.InternalServiceToken)
	testService := service.NewTestService(testStorage, permissions, log, documents)
	controller := testgrpc.NewTestController(testService, cfg.GatewaySharedSecret)
	return &App{GRPCServer: grpcapp.New(log, controller, cfg.GRPC.Port, cfg.GRPC.AllowedOrigins), releaseStoreLock: release}
}

func (a *App) Close() { a.releaseStoreLock() }
