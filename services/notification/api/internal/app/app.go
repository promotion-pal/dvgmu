package app

import (
	"database/sql"
	"log/slog"

	grpcapp "dvgmu/notification/internal/app/grpc"
	"dvgmu/notification/internal/config"
	"dvgmu/notification/internal/grpc"
	"dvgmu/notification/internal/inbox"
	"dvgmu/notification/internal/service"
	"dvgmu/notification/internal/utils"
)

type App struct {
	DB         *sql.DB
	GRPCServer *grpcapp.App
}

func newManager(log *slog.Logger, cfg *config.Config) *utils.Manager {
	manager := utils.NewManager(log)

	if cfg.SMTP.Host != "" && !utils.ValidEmail(cfg.SMTP.From) {
		log.Warn("invalid SMTP_FROM, email channel is disabled")
	} else if cfg.DSN == "" && cfg.SMTP.Host != "" {
		manager.Register(utils.ChannelEmail, utils.NewEmailProvider(
			cfg.SMTP.Host,
			cfg.SMTP.Port,
			cfg.SMTP.From,
			cfg.SMTP.Password,
			cfg.SMTP.TLSSkipVerify,
		))
	} else if cfg.DSN == "" {
		log.Warn("smtp host is empty, email channel is disabled")
	}
	return manager
}

func New(
	log *slog.Logger,
	cfg *config.Config,
) *App {
	notificationService := service.NewNotificationService(log, newManager(log, cfg))
	notificationHandler := grpc.NotificationNewController(notificationService, log, nil, cfg.InternalToken)

	var feed *inbox.Server
	var db *sql.DB
	if cfg.DSN != "" {
		if cfg.Reader == "" {
			panic("INBOX_READER_TOKEN is required for the inbox")
		}
		var err error
		db, err = inbox.Open(cfg.DSN)
		if err != nil {
			log.Error("initialize inbox database", "error", err)
			panic("inbox database unavailable")
		}
		feed = &inbox.Server{DB: db, Reader: cfg.Reader, Publishers: map[string]string{
			"halls": cfg.Halls, "certificates": cfg.Certificates, "tasks": cfg.Tasks, "schedula": cfg.Schedula, "salaria": cfg.Salaria,
		}}
		feed.StartDelivery(cfg.SMTP)
		notificationHandler.SetDirectEmailSender(feed)
	}
	grpcApp := grpcapp.New(
		log,
		notificationHandler, feed,
		cfg.GRPC.Port,
		cfg.GRPC.CORSAllowedOrigins,
	)

	return &App{
		GRPCServer: grpcApp, DB: db,
	}
}
