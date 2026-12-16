package storemigration

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"hash"
	"log/slog"
	"regexp"
	"strings"

	"dvgmu/test/internal/config"
	"dvgmu/test/internal/storage"
	"github.com/jackc/pgx/v5"
)

type tableSpec struct {
	name   string
	filter string
}

// The order follows the foreign keys. Question and option versions, including
// inactive ones referenced by old attempts, are copied with their original IDs.
var tables = []tableSpec{
	{"tests", "t.test_type = $1"},
	{"test_questions", "t.test_id IN (SELECT id FROM tests WHERE test_type = $1)"},
	{"test_options", "t.question_id IN (SELECT q.id FROM test_questions q JOIN tests b ON b.id = q.test_id WHERE b.test_type = $1)"},
	{"test_sessions", "t.test_id IN (SELECT id FROM tests WHERE test_type = $1)"},
	{"test_session_groups", "t.session_id IN (SELECT s.id FROM test_sessions s JOIN tests b ON b.id = s.test_id WHERE b.test_type = $1)"},
	{"test_session_students", "t.session_id IN (SELECT s.id FROM test_sessions s JOIN tests b ON b.id = s.test_id WHERE b.test_type = $1)"},
	{"test_session_section_quotas", "t.session_id IN (SELECT s.id FROM test_sessions s JOIN tests b ON b.id = s.test_id WHERE b.test_type = $1)"},
	{"test_attempts", "t.session_id IN (SELECT s.id FROM test_sessions s JOIN tests b ON b.id = s.test_id WHERE b.test_type = $1)"},
	{"test_answers", "t.attempt_id IN (SELECT a.id FROM test_attempts a JOIN test_sessions s ON s.id = a.session_id JOIN tests b ON b.id = s.test_id WHERE b.test_type = $1)"},
	{"test_banks", "(CASE WHEN t.test_type = 'current' THEN 'current' WHEN t.exam_kind = 'gia' THEN 'gia' WHEN t.exam_kind = 'pre_exam' THEN 'pre_exam' ELSE 'exam' END) = $1"},
	{"test_bank_variants", "t.bank_id IN (SELECT id FROM test_banks WHERE (CASE WHEN test_type = 'current' THEN 'current' WHEN exam_kind = 'gia' THEN 'gia' WHEN exam_kind = 'pre_exam' THEN 'pre_exam' ELSE 'exam' END) = $1)"},
}

var databaseName = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)

func Run(ctx context.Context, cfg config.DatabaseConfig, log *slog.Logger) error {
	if cfg.DBName == "" {
		return fmt.Errorf("DB_NAME is required")
	}
	names := map[string]string{"exam": cfg.DBName + "_exam", "pre_exam": cfg.DBName + "_pre_exam", "gia": cfg.DBName + "_gia"}
	for _, name := range names {
		if len(name) > 63 || !databaseName.MatchString(name) {
			return fmt.Errorf("invalid destination database name %q", name)
		}
	}
	base, err := storage.New(cfg, log)
	if err != nil {
		return err
	}
	pool, err := base.DB()
	if err != nil {
		return err
	}
	defer pool.Close()
	release, err := storage.AcquireStoreLock(ctx, base, true)
	if err != nil {
		return err
	}
	defer release()
	if err := storage.MigrateDatabase(base, log); err != nil {
		return err
	}
	var active bool
	if err := pool.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM test_store_state WHERE singleton)").Scan(&active); err != nil {
		return err
	}
	if active {
		return fmt.Errorf("test storage is already split; no changes made")
	}

	destinations := make(map[string]*sql.DB)
	for _, kind := range []string{"exam", "pre_exam", "gia"} {
		name := names[kind]
		var exists bool
		if err := pool.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1)", name).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			if _, err := pool.ExecContext(ctx, "CREATE DATABASE "+pgx.Identifier{name}.Sanitize()); err != nil {
				return fmt.Errorf("create %s: %w", name, err)
			}
		}
		targetCfg := cfg
		targetCfg.DBName = name
		target, err := storage.New(targetCfg, log)
		if err != nil {
			return err
		}
		targetPool, err := target.DB()
		if err != nil {
			return err
		}
		defer targetPool.Close()
		if exists {
			var owned, hasTables bool
			if err := targetPool.QueryRowContext(ctx, "SELECT to_regclass('public.test_store_state') IS NOT NULL, EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p'))").Scan(&owned, &hasTables); err != nil {
				return err
			}
			if !owned && hasTables {
				return fmt.Errorf("destination %s contains unrelated tables; refusing to migrate", name)
			}
			if owned {
				var active bool
				if err := targetPool.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM test_store_state WHERE singleton)").Scan(&active); err != nil {
					return err
				}
				if active {
					return fmt.Errorf("destination %s is already an active test store; refusing to migrate", name)
				}
			}
		}
		if err := storage.MigrateDatabase(target, log); err != nil {
			return fmt.Errorf("migrate %s: %w", name, err)
		}
		destinations[kind] = targetPool
	}

	source, err := pool.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer source.Rollback()
	tableNames := make([]string, 0, len(tables))
	for _, table := range tables {
		tableNames = append(tableNames, table.name)
	}
	// Prevent writes to the source during the copy. Stop older API versions
	// before running this command, since they do not acquire the store lock.
	if _, err := source.ExecContext(ctx, "LOCK TABLE "+strings.Join(tableNames, ", ")+" IN SHARE MODE"); err != nil {
		return err
	}
	for _, table := range tables {
		var maxID int64
		if err := source.QueryRowContext(ctx, "SELECT COALESCE(MAX(id), 0) FROM "+table.name).Scan(&maxID); err != nil {
			return err
		}
		if maxID >= storage.StoreIDRange {
			return fmt.Errorf("%s contains IDs outside the legacy range", table.name)
		}
	}
	for _, kind := range []string{"exam", "pre_exam", "gia"} {
		offset := storage.StoreIDRange
		if kind == "pre_exam" {
			offset *= 2
		} else if kind == "gia" {
			offset *= 3
		}
		if err := copyStore(ctx, source, destinations[kind], kind, offset); err != nil {
			return fmt.Errorf("copy %s: %w", kind, err)
		}
	}
	for _, route := range []struct{ resource, query string }{
		{"test", "SELECT id, test_type FROM tests WHERE test_type IN ('exam', 'pre_exam', 'gia')"},
		{"session", "SELECT s.id, b.test_type FROM test_sessions s JOIN tests b ON b.id = s.test_id WHERE b.test_type IN ('exam', 'pre_exam', 'gia')"},
		{"attempt", "SELECT a.id, b.test_type FROM test_attempts a JOIN test_sessions s ON s.id = a.session_id JOIN tests b ON b.id = s.test_id WHERE b.test_type IN ('exam', 'pre_exam', 'gia')"},
	} {
		if _, err := source.ExecContext(ctx, "INSERT INTO test_store_routes (resource, id, test_type) SELECT $1, id, test_type FROM ("+route.query+") r", route.resource); err != nil {
			return fmt.Errorf("write %s routes: %w", route.resource, err)
		}
	}
	if _, err := source.ExecContext(ctx, "INSERT INTO test_store_state (singleton, exam_database, pre_exam_database, gia_database) VALUES (TRUE, $1, $2, $3)", names["exam"], names["pre_exam"], names["gia"]); err != nil {
		return err
	}
	if err := source.Commit(); err != nil {
		return err
	}
	log.Info("test storage split activated", "exam_database", names["exam"], "pre_exam_database", names["pre_exam"], "gia_database", names["gia"])
	return nil
}

func copyStore(ctx context.Context, source *sql.Tx, target *sql.DB, kind string, offset int64) error {
	tx, err := target.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	empty := true
	for _, table := range tables {
		var n int64
		if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+table.name).Scan(&n); err != nil {
			return err
		}
		if n != 0 {
			empty = false
		}
	}
	if empty {
		for _, table := range tables {
			if err := copyTable(ctx, source, tx, table, kind); err != nil {
				return fmt.Errorf("%s: %w", table.name, err)
			}
		}
	}
	// A previous interrupted run may have committed a destination. Reuse it
	// only when every row matches the locked source. Never overwrite data.
	for _, table := range tables {
		srcHash, err := fingerprint(ctx, source, table, kind)
		if err != nil {
			return err
		}
		dstHash, err := fingerprint(ctx, tx, table, "")
		if err != nil {
			return err
		}
		if srcHash != dstHash {
			return fmt.Errorf("%s differs from source; destination left untouched", table.name)
		}
		if _, err := tx.ExecContext(ctx, "SELECT setval(pg_get_serial_sequence($1, 'id'), $2, true)", table.name, offset); err != nil {
			return fmt.Errorf("set %s sequence: %w", table.name, err)
		}
	}
	return tx.Commit()
}

func copyTable(ctx context.Context, source, target *sql.Tx, table tableSpec, kind string) error {
	rows, err := source.QueryContext(ctx, "SELECT t.* FROM "+table.name+" t WHERE "+table.filter+" ORDER BY t.id", kind)
	if err != nil {
		return err
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil {
		return err
	}
	quoted := make([]string, len(columns))
	for i, col := range columns {
		quoted[i] = pgx.Identifier{col}.Sanitize()
	}
	prefix := "INSERT INTO " + table.name + " (" + strings.Join(quoted, ",") + ") VALUES "
	var values []any
	var tuples []string
	flush := func() error {
		if len(tuples) == 0 {
			return nil
		}
		_, err := target.ExecContext(ctx, prefix+strings.Join(tuples, ","), values...)
		values, tuples = nil, nil
		return err
	}
	for rows.Next() {
		data := make([]any, len(columns))
		destinations := make([]any, len(columns))
		for i := range data {
			destinations[i] = &data[i]
		}
		if err := rows.Scan(destinations...); err != nil {
			return err
		}
		placeholders := make([]string, len(data))
		for i, value := range data {
			// PostgreSQL returns JSON and numeric values as byte slices through
			// database/sql. Passing text lets the destination infer its type.
			if bytes, ok := value.([]byte); ok {
				value = string(bytes)
			}
			values = append(values, value)
			placeholders[i] = fmt.Sprintf("$%d", len(values))
		}
		tuples = append(tuples, "("+strings.Join(placeholders, ",")+")")
		if len(tuples) >= 200 {
			if err := flush(); err != nil {
				return err
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return flush()
}

func fingerprint(ctx context.Context, tx *sql.Tx, table tableSpec, kind string) (string, error) {
	query := "SELECT to_jsonb(t)::text FROM " + table.name + " t"
	args := []any{}
	if kind != "" {
		query += " WHERE " + table.filter
		args = append(args, kind)
	}
	rows, err := tx.QueryContext(ctx, query+" ORDER BY t.id", args...)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var digest hash.Hash = sha256.New()
	for rows.Next() {
		var row string
		if err := rows.Scan(&row); err != nil {
			return "", err
		}
		_, _ = digest.Write([]byte(row))
		_, _ = digest.Write([]byte{'\n'})
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", digest.Sum(nil)), nil
}
