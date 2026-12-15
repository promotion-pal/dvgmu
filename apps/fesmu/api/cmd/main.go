package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"dvgmu/api/internal/app"
	"dvgmu/api/internal/config"

	"github.com/joho/godotenv"
)

var Version = "dev"

func main() {
	_ = godotenv.Load(".env")

	cfg := config.MustLoad()

	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelDebug,
	}))
	log.Info("starting dvgmu-api", "version", Version)

	application := app.New(log, cfg)
	ctx, cancel := context.WithCancel(context.Background())
	go application.DeliverCertificates(ctx)

	go func() {
		application.GRPCServer.MustRun()
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)

	<-stop
	cancel()

	application.GRPCServer.Stop()
	log.Info("Server gracefully stopped")
}
