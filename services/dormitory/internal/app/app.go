package app

import (
	"log/slog"

	dormitory "dvgmu/dormitory"
	grpcapp "dvgmu/dormitory/internal/app/grpc"
	mdmclient "dvgmu/dormitory/internal/clients/mdm"
	"dvgmu/dormitory/internal/config"
	dormitorygrpc "dvgmu/dormitory/internal/grpc"
	"dvgmu/dormitory/internal/service"
	"dvgmu/dormitory/internal/storage"
	"fesmu/contract/interservice"
	"fesmu/contract/mdm/service/serviceconnect"
	"github.com/pressly/goose/v3"
)

type App struct{ GRPCServer *grpcapp.App }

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
	goose.SetBaseFS(dormitory.MigrationsFS)
	goose.SetTableName("goose_db_version_dormitory")
	log.Info("running Dormitory database migrations")
	if err := goose.Up(sqlDB, "db/migrations/dormitory"); err != nil {
		panic(err)
	}
	log.Info("Dormitory database migrations applied")

	registrationStorage := storage.NewRegistrationStorage(db)
	registrationService := service.NewRegistrationService(registrationStorage)
	accessRequestService := service.NewAccessRequestService(storage.NewAccessRequestStorage(db))
	mdmClient := serviceconnect.NewUserServiceClient(
		interservice.NewHTTPClient(cfg.GRPC.Timeout),
		cfg.MDM.URL,
		interservice.GRPCOption(),
	)
	permissionChecker := mdmclient.New(mdmClient, cfg.GatewaySharedSecret, cfg.InternalServiceToken)
	controller := dormitorygrpc.NewRegistrationController(registrationService, permissionChecker, permissionChecker, accessRequestService, permissionChecker, cfg.GatewaySharedSecret)
	return &App{GRPCServer: grpcapp.New(log, controller, cfg.GRPC.Port, cfg.GRPC.AllowedOrigins)}
}
