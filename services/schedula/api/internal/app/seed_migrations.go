package app

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"

	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"dvgmu/schedula/internal/seed2026"
	"dvgmu/schedula/internal/service"
)

const autumn2026SeedVersion = 42

func autumn2026SeedMigration(fetchGroups service.GroupsFetch, log *slog.Logger, archives ...string) *goose.Migration {
	return goose.NewGoMigration(autumn2026SeedVersion, &goose.GoFunc{
		RunTx: func(ctx context.Context, tx *sql.Tx) error {
			hasData, err := hasAutumn2026Data(ctx, tx)
			if err != nil {
				return fmt.Errorf("check autumn 2026 schedule: %w", err)
			}
			if hasData {
				return errors.New("2026/27 schedule already contains data; refusing to mark the seed migration as applied")
			}

			log.Info("seeding autumn 2026 schedule")
			groups, err := fetchGroups(ctx)
			if err != nil {
				return fmt.Errorf("fetch active MDM groups for autumn 2026 schedule: %w", err)
			}
			db, err := gorm.Open(postgres.New(postgres.Config{Conn: tx}), &gorm.Config{
				TranslateError: true,
				Logger:         logger.Discard,
			})
			if err != nil {
				return errors.New("open transaction for autumn 2026 schedule")
			}
			report, err := seed2026.Run(ctx, db, groups, true, archives...)
			if err != nil {
				return fmt.Errorf("seed autumn 2026 schedule: %w", err)
			}
			log.Info("autumn 2026 schedule seeded",
				"groups", report.Groups,
				"subjects", report.Subjects,
				"workload_items", report.Items,
				"cycles", report.Cycles,
				"draft_events", report.Events,
				"unplaced_hours", report.UnplacedHours,
			)
			return nil
		},
	}, nil)
}

func hasAutumn2026Data(ctx context.Context, tx *sql.Tx) (bool, error) {
	const query = `SELECT EXISTS (
		SELECT FROM workload_items w JOIN terms t ON t.id = w.term_id WHERE t.academic_year = 2026
	) OR EXISTS (
		SELECT FROM events e JOIN terms t ON t.id = e.term_id WHERE t.academic_year = 2026
	) OR EXISTS (
		SELECT FROM course_plans p JOIN terms t ON t.id = p.term_id WHERE t.academic_year = 2026
	)`
	var hasData bool
	err := tx.QueryRowContext(ctx, query).Scan(&hasData)
	return hasData, err
}
