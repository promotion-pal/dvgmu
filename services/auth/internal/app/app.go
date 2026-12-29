package app

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	authservice "dvgmu/auth"
	"dvgmu/auth/internal/auth"
	mdmclient "dvgmu/auth/internal/clients/mdm"
	"dvgmu/auth/internal/config"
	"dvgmu/auth/internal/provider/adfs"
	"dvgmu/auth/internal/provider/authdb"
	"dvgmu/auth/internal/storage"
	"fesmu/contract/interservice"
	"fesmu/contract/mdm/service/serviceconnect"
	"github.com/pressly/goose/v3"
)

type App struct {
	server *http.Server
	log    *slog.Logger
}

func New(cfg config.Config, log *slog.Logger) (*App, error) {
	if cfg.Provider != "auth-test-db" && cfg.Provider != "test-db" {
		return nil, fmt.Errorf("unsupported AUTH_PROVIDER %q", cfg.Provider)
	}
	var adfsAuthenticator adfs.Authenticator
	switch cfg.ADFSMode {
	case "ws-trust":
		if cfg.RuntimeEnv == "production" || cfg.RuntimeEnv == "prod" {
			endpoint, err := url.Parse(cfg.ADFSWSTrustURL)
			if err != nil || endpoint.Scheme != "https" || endpoint.Host == "" {
				return nil, fmt.Errorf("production AD FS WS-Trust endpoint must be a valid HTTPS URL")
			}
		}
		if cfg.ADFSInsecureSkipVerify {
			log.Warn("AD FS TLS certificate verification disabled by AUTH_ADFS_INSECURE_SKIP_VERIFY")
		}
		client, err := adfs.NewClientWithTLS(cfg.ADFSWSTrustURL, cfg.ADFSRelyingParty, cfg.ADFSTimeout, cfg.ADFSCACertFile, cfg.ADFSInsecureSkipVerify, cfg.ADFSUPNSuffix)
		if err != nil {
			return nil, fmt.Errorf("configure AD FS authenticator: %w", err)
		}
		adfsAuthenticator = client
	case "mock":
		if cfg.RuntimeEnv == "production" || cfg.RuntimeEnv == "prod" {
			return nil, fmt.Errorf("AUTH_ADFS_MODE=mock is forbidden in production")
		}
		if cfg.ADFSMockPassword == "" {
			return nil, fmt.Errorf("AUTH_ADFS_MOCK_PASSWORD is required when AUTH_ADFS_MODE=mock")
		}
		adfsAuthenticator = adfs.Mock{Password: cfg.ADFSMockPassword}
	default:
		return nil, fmt.Errorf("unsupported AUTH_ADFS_MODE %q", cfg.ADFSMode)
	}
	db, err := storage.Open(cfg.Database)
	if err != nil {
		return nil, fmt.Errorf("open Auth database: %w", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		return nil, fmt.Errorf("get Auth SQL database: %w", err)
	}
	if err := goose.SetDialect("postgres"); err != nil {
		return nil, err
	}
	goose.SetBaseFS(authservice.MigrationsFS)
	goose.SetTableName("goose_db_version_auth")
	if err := goose.Up(sqlDB, "db/migrations"); err != nil {
		return nil, fmt.Errorf("apply Auth migrations: %w", err)
	}

	identities := storage.NewIdentityStore(db)
	mapper := authdb.NewMapper(identities)
	mdmRPC := serviceconnect.NewUserServiceClient(
		interservice.NewHTTPClient(5*time.Second),
		cfg.MDMURL,
		interservice.GRPCOption(),
	)
	mdm := mdmclient.New(mdmRPC, cfg.MDMInternalToken)
	provider := authdb.New(identities, mdm, adfsAuthenticator).WithActivation(
		identities,
		authdb.NewNotificationMail(cfg.NotificationURL, cfg.NotificationInternalToken),
		cfg.PortalURL,
	)
	core, err := auth.New(auth.Config{
		Port:         cfg.Port,
		JWTSecret:    cfg.JWTSecret,
		JWTIssuer:    cfg.JWTIssuer,
		TokenTTL:     15 * time.Minute,
		CookieSecure: cfg.CookieSecure,
		CookieDomain: cfg.CookieDomain,
	}, provider, mapper, mdm, identities, log)
	if err != nil {
		return nil, err
	}
	return &App{
		server: &http.Server{Addr: ":" + cfg.Port, Handler: core.Handler(), ReadHeaderTimeout: 5 * time.Second},
		log:    log,
	}, nil
}

func (a *App) Run() error {
	a.log.Info("Auth server started")
	if err := a.server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		return err
	}
	return nil
}

func (a *App) Stop() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = a.server.Shutdown(ctx)
}
