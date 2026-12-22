package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"dvgmu/notification/internal/app"
	"dvgmu/notification/internal/config"

	"github.com/joho/godotenv"
)

var Version = "dev"

func main() {
	_ = godotenv.Load("../.env")

	cfg := config.MustLoad()

	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelDebug,
	}))
	log.Info("starting notification-api", "version", Version)

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	application, err := app.New(ctx, log, cfg)
	if err != nil {
		log.Error("notification startup failed", "error", err)
		os.Exit(1)
	}
	defer application.Center.Close()
	workersDone := make(chan struct{})
	go func() { defer close(workersDone); application.Center.Run(ctx) }()

	go func() {
		application.GRPCServer.MustRun()
	}()

	<-ctx.Done()

	application.GRPCServer.Stop()
	<-workersDone
	log.Info("Server gracefully stopped")
}
