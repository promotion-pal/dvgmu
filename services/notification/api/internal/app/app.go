package app

import (
	"context"
	"log/slog"

	grpcapp "dvgmu/notification/internal/app/grpc"
	"dvgmu/notification/internal/center"
	"dvgmu/notification/internal/config"
	"dvgmu/notification/internal/grpc"
	"dvgmu/notification/internal/service"
	"dvgmu/notification/internal/utils"
)

type App struct {
	GRPCServer *grpcapp.App
	Center     *center.Center
}

func New(ctx context.Context,
	log *slog.Logger,
	cfg *config.Config,
) (*App, error) {
	credentials, err := center.NewCredentials(log, cfg.PortalToken, cfg.LegacyToken, cfg.Sources)
	if err != nil {
		return nil, err
	}
	manager := utils.NewManager(log)

	if cfg.SMTP.Host != "" {
		manager.Register(utils.ChannelEmail, utils.NewEmailProvider(
			cfg.SMTP.Host,
			cfg.SMTP.Port,
			cfg.SMTP.From,
			cfg.SMTP.Password,
			cfg.SMTP.TLSSkipVerify,
		))
	} else {
		log.Warn("smtp host is empty, email channel is disabled")
	}

	notificationService := service.NewNotificationService(log, manager)
	notificationHandler := grpc.NotificationNewController(notificationService, log)

	notifications, err := center.New(ctx, log, cfg.DatabaseURL, cfg.MDMURL, cfg.PortalURL, manager, credentials)
	if err != nil {
		return nil, err
	}

	grpcApp := grpcapp.New(
		log,
		notificationHandler, notifications, credentials,
		cfg.GRPC.Host, cfg.GRPC.Port,
		cfg.GRPC.CORSAllowedOrigins,
	)

	return &App{
		GRPCServer: grpcApp, Center: notifications,
	}, nil
}
