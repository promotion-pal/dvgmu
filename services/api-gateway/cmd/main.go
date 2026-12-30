package main

import (
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"dvgmu/api-gateway/internal/gateway"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	application, err := gateway.New(gateway.Config{
		Port:                    env("GATEWAY_PORT", "4000"),
		AuthURL:                 env("AUTH_URL", "http://dvgmu_auth:4000"),
		MDMURL:                  env("MDM_URL", "http://dvgmu_mdm_api:4000"),
		TicketsURL:              env("TICKETS_URL", "http://dvgmu_ticket_api:4000"),
		TestURL:                 env("TEST_URL", "http://dvgmu_test_api:4000"),
		DormitoryURL:            env("DORMITORY_URL", "http://dvgmu_dormitory_api:4000"),
		FileURL:                 env("FILE_URL", "http://dvgmu_file_api:4000"),
		AnalyticsURL:            env("ANALYTICS_URL", "http://dvgmu_analytics_api:4000"),
		ControlURL:              env("CONTROL_URL", "http://dvgmu_control_api:4000"),
		PurchaseURL:             env("PURCHASE_URL", "http://dvgmu_purchase_api:4000"),
		SchedulaURL:             env("SCHEDULA_URL", "http://dvgmu_apps_schedula_api:4000"),
		SchedulaToken:           os.Getenv("SCHEDULA_INTERNAL_TOKEN"),
		SalariaURL:              os.Getenv("SALARIA_URL"),
		TasksURL:                env("TASKS_URL", "http://dvgmu_tasks_api:4000"),
		NotificationURL:         os.Getenv("NOTIFICATION_URL"),
		InboxReaderToken:        os.Getenv("INBOX_READER_TOKEN"),
		FacilitiesURL:           env("FACILITIES_URL", "http://dvgmu_facilities_api:4000"),
		FacilitiesReadToken:     os.Getenv("FACILITIES_READ_TOKEN"),
		FacilitiesInternalToken: os.Getenv("FACILITIES_INTERNAL_TOKEN"),
		JWTSecret:               os.Getenv("JWT_SECRET"),
		SharedSecret:            os.Getenv("GATEWAY_SHARED_SECRET"),
		JWTIssuer:               env("JWT_ISSUER", "dvgmu-auth"),
		AllowedOrigins:          split(env("GATEWAY_ALLOWED_ORIGINS", "http://localhost:5173")),
	}, log)
	if err != nil {
		log.Error("gateway configuration is invalid", slog.String("error", err.Error()))
		os.Exit(1)
	}
	server := &http.Server{Addr: ":" + application.Port, Handler: application.Handler(), ReadHeaderTimeout: 5 * time.Second}
	log.Info("API gateway started", slog.String("port", application.Port))
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Error("API gateway stopped", slog.String("error", err.Error()))
		os.Exit(1)
	}
}

func split(value string) []string {
	parts := strings.Split(value, ",")
	origins := make([]string, 0, len(parts))
	for _, part := range parts {
		if origin := strings.TrimSpace(part); origin != "" {
			origins = append(origins, origin)
		}
	}
	return origins
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
