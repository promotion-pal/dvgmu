package app

import (
	"log/slog"

	"dvgmu/control/db/migrations"
	grpcapp "dvgmu/control/internal/app/grpc"
	"dvgmu/control/internal/config"
	controlgrpc "dvgmu/control/internal/grpc"
	"dvgmu/control/internal/service"
	"dvgmu/control/internal/storage"
	"github.com/pressly/goose/v3"
)

type App struct{ GRPCServer *grpcapp.App }

func New(log *slog.Logger, cfg *config.Config, origins []string) *App {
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
	goose.SetBaseFS(migrations.FS)
	if err := goose.Up(sqlDB, "content"); err != nil {
		panic(err)
	}
	contentStorage := storage.NewContentStorage(db)
	contentService := service.NewContentService(contentStorage)
	controller := controlgrpc.NewContentController(contentService, cfg.GatewaySharedSecret)
	return &App{GRPCServer: grpcapp.New(log, controller, cfg.GRPC.Port, origins)}
}
