package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"dvgmu/test/internal/config"
	"dvgmu/test/internal/storemigration"
	"github.com/joho/godotenv"
)

func main() {
	_ = godotenv.Load(".env")
	cfg := config.MustLoad()
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	if err := storemigration.Run(ctx, cfg.Database, log); err != nil {
		log.Error("test storage migration failed", "error", err)
		os.Exit(1)
	}
}
