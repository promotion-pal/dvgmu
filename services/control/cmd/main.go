package main

import (
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"dvgmu/control/internal/app"
	"dvgmu/control/internal/config"
	"github.com/joho/godotenv"
)

func main() {
	_ = godotenv.Load(".env")
	cfg := config.MustLoad()
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	log.Info("starting clinic content control API")
	application := app.New(log, cfg, split(os.Getenv("CONTROL_ALLOWED_ORIGINS")))
	go func() {
		if err := application.GRPCServer.Run(); err != nil {
			log.Error("control server stopped", "error", err)
			os.Exit(1)
		}
	}()
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)
	<-stop
	application.GRPCServer.Stop()
}

func split(value string) []string {
	var result []string
	for _, part := range strings.Split(value, ",") {
		if v := strings.TrimSpace(part); v != "" {
			result = append(result, v)
		}
	}
	return result
}
