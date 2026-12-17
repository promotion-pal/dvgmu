package app

import (
	"log/slog"

	"dvgmu/purchase"
	grpcapp "dvgmu/purchase/internal/app/grpc"
	mdmclient "dvgmu/purchase/internal/clients/mdm"
	"dvgmu/purchase/internal/config"
	purchasegrpc "dvgmu/purchase/internal/grpc"
	"dvgmu/purchase/internal/service"
	"dvgmu/purchase/internal/storage"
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
	goose.SetBaseFS(purchase.MigrationsFS)
	log.Info("running purchase database migrations")
	if err := goose.Up(sqlDB, "db/migrations/purchase"); err != nil {
		panic(err)
	}
	log.Info("purchase database migrations applied")

	purchaseStorage := storage.NewPurchaseStorage(db)
	mdmClient := serviceconnect.NewUserServiceClient(
		interservice.NewHTTPClient(cfg.GRPC.Timeout),
		cfg.MDM.URL,
		interservice.GRPCOption(),
	)
	permissionChecker := mdmclient.New(mdmClient, cfg.GatewaySharedSecret)
	purchaseService := service.NewPurchaseService(purchaseStorage, permissionChecker)
	controller := purchasegrpc.NewPurchaseController(purchaseService, cfg.GatewaySharedSecret)
	return &App{GRPCServer: grpcapp.New(log, controller, cfg.GRPC.Port, cfg.GRPC.AllowedOrigins)}
}
