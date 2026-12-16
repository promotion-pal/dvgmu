package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"

	"dvgmu/test"
	"dvgmu/test/internal/config"
	"github.com/pressly/goose/v3"
	"gorm.io/gorm"
)

const storeLockID int64 = 7109231561042

// AcquireStoreLock prevents the migration command from running while the new
// test API is serving requests. Older API versions must be stopped separately.
func AcquireStoreLock(ctx context.Context, db *gorm.DB, exclusive bool) (func(), error) {
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	conn, err := pool.Conn(ctx)
	if err != nil {
		return nil, err
	}
	lock, unlock := "pg_try_advisory_lock_shared", "pg_advisory_unlock_shared"
	if exclusive {
		lock, unlock = "pg_try_advisory_lock", "pg_advisory_unlock"
	}
	var acquired bool
	if err := conn.QueryRowContext(ctx, "SELECT "+lock+"($1)", storeLockID).Scan(&acquired); err != nil || !acquired {
		conn.Close()
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("test storage is in use; stop the test API before migration")
	}
	return func() {
		var ignored bool
		_ = conn.QueryRowContext(context.Background(), "SELECT "+unlock+"($1)", storeLockID).Scan(&ignored)
		_ = conn.Close()
	}, nil
}

func MigrateDatabase(db *gorm.DB, log *slog.Logger) error {
	pool, err := db.DB()
	if err != nil {
		return err
	}
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	goose.SetBaseFS(test.MigrationsFS)
	log.Info("running test database migrations")
	if err := goose.Up(pool, "db/migrations/test"); err != nil {
		return err
	}
	return nil
}

// OpenTestStorage uses the split only after the offline import has committed.
func OpenTestStorage(cfg config.DatabaseConfig, base *gorm.DB, log *slog.Logger) (*TestStorage, error) {
	pool, err := base.DB()
	if err != nil {
		return nil, err
	}
	var examName, preExamName, giaName string
	err = pool.QueryRow("SELECT exam_database, pre_exam_database, gia_database FROM test_store_state WHERE singleton = TRUE").Scan(&examName, &preExamName, &giaName)
	if errors.Is(err, sql.ErrNoRows) {
		return NewTestStorage(base), nil
	}
	if err != nil {
		return nil, fmt.Errorf("read test storage state: %w", err)
	}
	if examName == cfg.DBName || preExamName == cfg.DBName || giaName == cfg.DBName || examName == preExamName || examName == giaName || preExamName == giaName {
		return nil, fmt.Errorf("invalid test storage database names")
	}
	examCfg, preCfg, giaCfg := cfg, cfg, cfg
	examCfg.DBName, preCfg.DBName, giaCfg.DBName = examName, preExamName, giaName
	examDB, err := New(examCfg, log)
	if err != nil {
		return nil, err
	}
	preDB, err := New(preCfg, log)
	if err != nil {
		return nil, err
	}
	giaDB, err := New(giaCfg, log)
	if err != nil {
		return nil, err
	}
	for _, db := range []*gorm.DB{examDB, preDB, giaDB} {
		if err := MigrateDatabase(db, log); err != nil {
			return nil, fmt.Errorf("migrate test storage: %w", err)
		}
	}
	return NewRoutedTestStorage(base, examDB, preDB, giaDB), nil
}
