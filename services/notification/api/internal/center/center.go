package center

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"time"

	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"dvgmu/notification/internal/utils"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
)

//go:embed migrations/*.sql
var migrations embed.FS

type Center struct {
	db         *gorm.DB
	log        *slog.Logger
	users      mdmconnect.UserServiceClient
	directory  mdmconnect.UserDirectoryServiceClient
	sender     utils.Sender
	portalURL  string
	categories []string
}

func openDB(dsn string) (*gorm.DB, error) {
	return gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
}

func migrate(ctx context.Context, db *sql.DB) error {
	files, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	provider, err := goose.NewProvider(goose.DialectPostgres, db, files)
	if err != nil {
		return err
	}
	_, err = provider.Up(ctx)
	return err
}

func New(ctx context.Context, log *slog.Logger, dsn, mdmURL, portalURL string, sender utils.Sender, credentials *Credentials) (*Center, error) {
	for _, raw := range []string{mdmURL, portalURL} {
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return nil, errors.New("invalid MDM or portal URL")
		}
	}
	if dsn == "" {
		return nil, errors.New("notification database is required")
	}
	db, err := openDB(dsn)
	if err != nil {
		return nil, errors.New("cannot connect to notification database")
	}
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	pool.SetMaxOpenConns(24)
	pool.SetMaxIdleConns(6)
	pool.SetConnMaxLifetime(30 * time.Minute)
	if err = migrate(ctx, pool); err != nil {
		pool.Close()
		return nil, err
	}
	client := &http.Client{Timeout: 8 * time.Second}
	categories := []string{"announcements"}
	for _, source := range credentials.sources {
		categories = append(categories, source.Categories...)
	}
	return &Center{categories: categories, db: db, log: log, sender: sender, portalURL: portalURL,
		users:     mdmconnect.NewUserServiceClient(client, mdmURL),
		directory: mdmconnect.NewUserDirectoryServiceClient(client, mdmURL)}, nil
}

func (c *Center) Close() error {
	pool, err := c.db.DB()
	if err != nil {
		return err
	}
	return pool.Close()
}

var uuidPattern = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

func validUUID(id string) bool {
	return uuidPattern.MatchString(id) && id != "00000000-0000-0000-0000-000000000000"
}
