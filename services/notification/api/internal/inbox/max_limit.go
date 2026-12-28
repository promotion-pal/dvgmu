package inbox

import (
	"context"
	"database/sql"
	"time"
)

const maxInterval = 510 * time.Millisecond

type maxDelay struct{ wait time.Duration }

func (d *maxDelay) Error() string { return "MAX dialog rate limit" }

// The queue and verification codes share one slot per dialog, including across replicas.
func (s *Server) sendMax(ctx context.Context, tx *sql.Tx, id, text string, code bool) error {
	key := s.digest("max-rate:" + id)
	var acquired bool
	if err := tx.QueryRowContext(ctx, "SELECT pg_try_advisory_xact_lock(hashtextextended($1,1))", id).Scan(&acquired); err != nil {
		return err
	}
	if !acquired {
		return &maxDelay{maxInterval}
	}
	var delay float64
	err := tx.QueryRowContext(ctx, `SELECT extract(epoch FROM next_at-clock_timestamp())
 FROM notification_max_limits WHERE address_hash=$1`, key).Scan(&delay)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if delay > 0 {
		wait := time.Duration(delay * float64(time.Second))
		if !code || wait > time.Second {
			return &maxDelay{wait}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
	err = s.bot.call(ctx, "/messages?user_id="+id, map[string]string{"text": text}, nil)
	interval := maxInterval
	if failure, ok := err.(*maxError); ok {
		interval = max(interval, failure.retryAfter)
	}
	_, dbErr := tx.ExecContext(ctx, `INSERT INTO notification_max_limits(address_hash,next_at)
 VALUES ($1,clock_timestamp()+$2*interval '1 second')
 ON CONFLICT(address_hash) DO UPDATE SET next_at=excluded.next_at`, key, interval.Seconds())
	if dbErr != nil {
		return dbErr
	}
	return err
}
