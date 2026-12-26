// Package inboxdelivery relays committed events from a service's own database.
// Only stable event IDs and retry state live in the outbox. The owner resolves
// recipients and rechecks eligibility immediately before publishing.
package inboxdelivery

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Event struct {
	Key    string
	Target string
	At     time.Time
}
type Resolve func(context.Context, Event) ([]*pb.PublishRequest, error)
type Worker struct {
	Source  string
	DB      *sql.DB
	Client  rpc.InboxPublisherServiceClient
	Token   string
	Resolve Resolve
	Pilot   map[string]bool
}

// Halls and certificates share the portal database. Keep their claims independent.
func (w *Worker) query(q string) string {
	if w.Source == "halls" {
		return strings.ReplaceAll(q, "inbox_outbox", "hall_inbox_outbox")
	}
	return q
}

func Enabled(source string) bool {
	return os.Getenv("PACKAGE_NOTIFICATION") != "" && os.Getenv("INBOX_"+strings.ToUpper(source)+"_TOKEN") != ""
}

func Run(ctx context.Context, db *sql.DB, source string, resolve Resolve) {
	url, token := os.Getenv("PACKAGE_NOTIFICATION"), os.Getenv("INBOX_"+strings.ToUpper(source)+"_TOKEN")
	if db == nil || url == "" || token == "" {
		return
	}
	pilot := map[string]bool{}
	for _, id := range strings.Split(os.Getenv("INBOX_PILOT_UUIDS"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			pilot[strings.ToLower(id)] = true
		}
	}
	w := Worker{Source: source, DB: db, Client: rpc.NewInboxPublisherServiceClient(&http.Client{Timeout: 5 * time.Second}, url), Token: token, Resolve: resolve, Pilot: pilot}
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	stats := time.NewTicker(time.Minute)
	defer stats.Stop()
	log := slog.With("source", source)
	for {
		for i := 0; i < 50 && ctx.Err() == nil; i++ {
			ok, err := w.Next(ctx)
			if err != nil && ctx.Err() == nil {
				log.Warn("inbox delivery deferred", "code", connect.CodeOf(err))
			}
			if !ok {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-stats.C:
			var count, retries int64
			var age float64
			if err := db.QueryRowContext(ctx, w.query(`SELECT count(*),coalesce(sum(attempts),0),coalesce(extract(epoch from now()-min(occurred_at)),0)
   FROM inbox_outbox WHERE occurred_at<=now()`)).Scan(&count, &retries, &age); err == nil && count > 0 {
				log.Info("inbox backlog", "pending", count, "attempts", retries, "oldest_seconds", age)
			}
		case <-tick.C:
		}
	}
}

// Next claims one due event with a lease. An interrupted fan-out can safely
// replay every recipient because Publish is idempotent.
func (w *Worker) Next(ctx context.Context) (bool, error) {
	var event Event
	var attempt int
	err := w.DB.QueryRowContext(ctx, w.query(`WITH pending AS (
 SELECT event_key FROM inbox_outbox WHERE retry_at<=now()
 ORDER BY retry_at,event_key LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE inbox_outbox o SET attempts=attempts+1,retry_at=now()+interval '2 minutes'
 FROM pending p WHERE o.event_key=p.event_key
 RETURNING o.event_key,o.target,o.occurred_at,o.attempts`)).Scan(&event.Key, &event.Target, &event.At, &attempt)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	messages, err := w.Resolve(ctx, event)
	if err == nil {
		for _, msg := range messages {
			if len(w.Pilot) > 0 && !w.Pilot[strings.ToLower(msg.RecipientUuid)] {
				continue
			}
			msg.EventKey = event.Key
			msg.OccurredAt = timestamppb.New(event.At)
			req := connect.NewRequest(msg)
			req.Header().Set("Authorization", "Bearer "+w.Token)
			if _, err = w.Client.Publish(ctx, req); connect.CodeOf(err) == connect.CodeInvalidArgument {
				// A malformed recipient must not prevent delivery to the rest of a group.
				slog.Warn("invalid inbox publication", "kind", msg.Kind.String())
				err = nil
				continue
			}
			if err != nil {
				break
			}
		}
	}
	if err != nil {
		_, retryErr := w.DB.ExecContext(ctx, w.query(`UPDATE inbox_outbox SET retry_at=now()+make_interval(secs=>$3)
  WHERE event_key=$1 AND attempts=$2`), event.Key, attempt, 1<<min(attempt, 9))
		return true, errors.Join(err, retryErr)
	}
	_, err = w.DB.ExecContext(ctx, w.query("DELETE FROM inbox_outbox WHERE event_key=$1 AND attempts=$2"), event.Key, attempt)
	if err == nil && len(messages) > 0 {
		slog.Debug("inbox event processed", "kind", messages[0].Kind.String(), "attempt", attempt, "delay_seconds", time.Since(event.At).Seconds())
	}
	return true, err
}
