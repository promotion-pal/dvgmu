package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"dvgmu/tasks/internal/app"
	"dvgmu/tasks/internal/config"
	"github.com/joho/godotenv"
)

var Version = "dev"

func main() {
	_ = godotenv.Load(".env")
	cfg := config.MustLoad()
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelDebug}))
	log.Info("starting tasks API", "version", Version)
	application := app.New(log, cfg)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	reviewsDone := make(chan struct{})
	go func() {
		defer close(reviewsDone)
		application.RunResultReviewWorker(ctx)
	}()
	go application.RunInbox(ctx)
	go application.GRPCServer.MustRun()

	<-ctx.Done()
	application.GRPCServer.Stop()
	<-reviewsDone
	log.Info("server stopped")
}
