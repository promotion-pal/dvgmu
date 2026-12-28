package app

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
	_ "github.com/jackc/pgx/v5/stdlib"
)

type inboxPublisherStub struct {
	mu       sync.Mutex
	requests []*pb.PublishRequest
	auth     []string
	failNext bool
}

func (s *inboxPublisherStub) Publish(_ context.Context, req *connect.Request[pb.PublishRequest]) (*connect.Response[pb.PublishResponse], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.requests = append(s.requests, req.Msg)
	s.auth = append(s.auth, req.Header().Get("Authorization"))
	if s.failNext {
		s.failNext = false
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("temporary outage"))
	}
	return connect.NewResponse(&pb.PublishResponse{Id: int64(len(s.requests))}), nil
}

func TestWorkerRetryPilotAndBearerToken(t *testing.T) {
	dsn := os.Getenv("TASKS_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable PostgreSQL")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	schema := fmt.Sprintf("inbox_worker_%d", time.Now().UnixNano())
	if _, err = db.Exec("CREATE SCHEMA " + schema); err != nil {
		t.Fatal(err)
	}
	defer db.Exec("DROP SCHEMA " + schema + " CASCADE")
	if _, err = db.Exec("SET search_path TO " + schema); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`CREATE TABLE inbox_outbox (
 event_key text PRIMARY KEY, target text NOT NULL, occurred_at timestamptz NOT NULL,
 attempts integer NOT NULL DEFAULT 0, retry_at timestamptz NOT NULL
);
 INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at) VALUES
 ('a-retry','retry-target',now(),now()),('b-pilot','pilot-target',now(),now()+interval '1 hour')`); err != nil {
		t.Fatal(err)
	}

	stub := &inboxPublisherStub{failNext: true}
	mux := http.NewServeMux()
	path, handler := rpc.NewInboxPublisherServiceHandler(stub)
	mux.Handle(path, handler)
	server := httptest.NewServer(mux)
	defer server.Close()
	const token = "test-inbox-token"
	worker := inboxdelivery.Worker{
		DB: db, Client: rpc.NewInboxPublisherServiceClient(server.Client(), server.URL), Token: token,
		Pilot: map[string]bool{"allowed-user": true},
		Resolve: func(_ context.Context, event inboxdelivery.Event) ([]*pb.PublishRequest, error) {
			if event.Key == "b-pilot" {
				return []*pb.PublishRequest{{RecipientUuid: "allowed-user"}, {RecipientUuid: "blocked-user"}}, nil
			}
			return []*pb.PublishRequest{{RecipientUuid: "allowed-user"}}, nil
		},
	}
	ctx := t.Context()

	ok, err := worker.Next(ctx)
	if !ok || connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("first attempt: ok=%v err=%v", ok, err)
	}
	var attempts int
	if err := db.QueryRow("SELECT attempts FROM inbox_outbox WHERE event_key='a-retry'").Scan(&attempts); err != nil || attempts != 1 {
		t.Fatalf("failed attempt count=%d err=%v", attempts, err)
	}
	if _, err := db.Exec("UPDATE inbox_outbox SET retry_at=now() WHERE event_key='a-retry'"); err != nil {
		t.Fatal(err)
	}
	ok, err = worker.Next(ctx)
	if !ok || err != nil {
		t.Fatalf("retry attempt: ok=%v err=%v", ok, err)
	}
	var remaining int
	if err := db.QueryRow("SELECT count(*) FROM inbox_outbox WHERE event_key='a-retry'").Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("successfully retried event remaining=%d err=%v", remaining, err)
	}

	if _, err := db.Exec("UPDATE inbox_outbox SET retry_at=now() WHERE event_key='b-pilot'"); err != nil {
		t.Fatal(err)
	}
	ok, err = worker.Next(ctx)
	if !ok || err != nil {
		t.Fatalf("pilot-filtered attempt: ok=%v err=%v", ok, err)
	}
	if err := db.QueryRow("SELECT count(*) FROM inbox_outbox WHERE event_key='b-pilot'").Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("pilot-filtered event remaining=%d err=%v", remaining, err)
	}

	stub.mu.Lock()
	defer stub.mu.Unlock()
	if len(stub.requests) != 3 {
		t.Fatalf("published %d requests, want 3", len(stub.requests))
	}
	for i, req := range stub.requests {
		if stub.auth[i] != "Bearer "+token {
			t.Errorf("request %d Authorization=%q", i, stub.auth[i])
		}
		if req.RecipientUuid != "allowed-user" || req.OccurredAt == nil || req.OccurredAt.CheckValid() != nil {
			t.Errorf("request %d missing eligible recipient or event timestamp: %v", i, req)
		}
	}
	if stub.requests[0].EventKey != "a-retry" || stub.requests[1].EventKey != "a-retry" {
		t.Errorf("retry changed event key: %q then %q", stub.requests[0].EventKey, stub.requests[1].EventKey)
	}
	if stub.requests[2].EventKey != "b-pilot" {
		t.Errorf("pilot event key=%q", stub.requests[2].EventKey)
	}
}
