package notificationclient_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"

	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
	notify "fesmu/notificationclient"
)

func event(id string) *notify.Event {
	return &notify.Event{
		EventId:    id,
		Recipients: []string{"00000000-0000-4000-8000-000000000001"},
		Content:    &notify.Content{Category: "meetings", Title: "Перенос встречи", Body: "Встреча начнётся в 14:00."},
	}
}

func client(t *testing.T, handler http.Handler) *notify.Client {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-source-token" {
			t.Error("missing publisher authorization")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		handler.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	c, err := notify.New(server.URL+"/", "test-source-token")
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestPublishRetry(t *testing.T) {
	for _, tc := range []struct {
		code     connect.Code
		success  bool
		attempts int32
	}{
		{connect.CodeUnavailable, true, 2},
		{connect.CodeDeadlineExceeded, true, 2},
		{connect.CodeUnavailable, false, 3},
		{connect.CodeAlreadyExists, false, 1},
		{connect.CodePermissionDenied, false, 1},
		{connect.CodeInvalidArgument, false, 1},
	} {
		t.Run(tc.code.String(), func(t *testing.T) {
			var calls atomic.Int32
			c := client(t, connect.NewUnaryHandler(rpc.NotificationPublisherServicePublishProcedure,
				func(_ context.Context, req *connect.Request[notify.Event]) (*connect.Response[notify.DeliveryStatus], error) {
					if req.Msg.EventId != "demo:18" || req.Msg.Content.GetTitle() != "Перенос встречи" || len(req.Msg.Recipients) != 1 {
						t.Error("event changed in transit")
					}
					if calls.Add(1) == 1 || !tc.success {
						return nil, connect.NewError(tc.code, errors.New("test failure"))
					}
					return connect.NewResponse(&notify.DeliveryStatus{EventId: req.Msg.EventId, Published: 1}), nil
				}))
			status, err := c.Publish(t.Context(), event("demo:18"))
			if tc.success && (err != nil || status.GetPublished() != 1) {
				t.Fatalf("status %v, err %v", status, err)
			}
			if !tc.success && connect.CodeOf(err) != tc.code {
				t.Fatalf("unexpected error %v", err)
			}
			if calls.Load() != tc.attempts {
				t.Fatalf("attempts %d, want %d", calls.Load(), tc.attempts)
			}
		})
	}
}

func TestBatchAndKeys(t *testing.T) {
	mux := http.NewServeMux()
	var calls atomic.Int32
	const batch = rpc.NotificationPublisherServicePublishBatchProcedure
	mux.Handle(batch, connect.NewUnaryHandler(batch,
		func(_ context.Context, req *connect.Request[pb.Events]) (*connect.Response[pb.DeliveryStatuses], error) {
			if len(req.Msg.Events) != 2 || req.Msg.Events[0].EventId != "demo:1" || req.Msg.Events[1].EventId != "demo:2" {
				t.Error("batch contents changed")
			}
			if calls.Add(1) == 1 {
				return nil, connect.NewError(connect.CodeUnavailable, errors.New("lost response"))
			}
			return connect.NewResponse(&pb.DeliveryStatuses{Results: []*notify.DeliveryStatus{{EventId: "demo:1"}, {EventId: "demo:2"}}}), nil
		}))
	for path, id := range map[string]string{rpc.NotificationPublisherServiceGetDeliveryStatusProcedure: "demo:1", rpc.NotificationPublisherServiceResolveProcedure: "demo:2"} {
		mux.Handle(path, connect.NewUnaryHandler(path, func(_ context.Context, req *connect.Request[pb.EventKey]) (*connect.Response[notify.DeliveryStatus], error) {
			if req.Msg.EventId != id {
				t.Error("wrong event key")
			}
			return connect.NewResponse(&notify.DeliveryStatus{EventId: req.Msg.EventId, Published: 1, EmailSent: 1}), nil
		}))
	}
	c := client(t, mux)
	res, err := c.PublishBatch(t.Context(), []*notify.Event{event("demo:1"), event("demo:2")})
	if err != nil || len(res) != 2 || res[1].EventId != "demo:2" || calls.Load() != 2 {
		t.Fatalf("batch %v, err %v", res, err)
	}
	status, err := c.GetDeliveryStatus(t.Context(), "demo:1")
	if err != nil || status.GetEmailSent() != 1 {
		t.Fatalf("status %v, err %v", status, err)
	}
	resolved, err := c.Resolve(t.Context(), "demo:2")
	if err != nil || resolved.GetEventId() != "demo:2" {
		t.Fatalf("resolved %v, err %v", resolved, err)
	}
}

func TestNoRequest(t *testing.T) {
	for _, args := range [][2]string{{"", "test-source-token"}, {"http://user:pass@localhost", "test-source-token"}, {"https://localhost", ""}, {"https://localhost/#", "test-source-token"}, {"http://localhost", "invalid-token-contains\nnewline"}} {
		if _, err := notify.New(args[0], args[1]); err == nil {
			t.Error("invalid configuration accepted")
		}
	}
	c := client(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Error("unexpected request")
		w.WriteHeader(http.StatusBadRequest)
	}))
	if _, err := c.Publish(t.Context(), nil); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	if _, err := c.PublishBatch(t.Context(), []*notify.Event{event("valid"), nil}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := c.Publish(ctx, event("demo:1")); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestRedirect(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("publisher followed redirect") }))
	defer target.Close()
	c := client(t, http.RedirectHandler(target.URL, http.StatusTemporaryRedirect))
	if _, err := c.Publish(t.Context(), event("demo:1")); err == nil {
		t.Error("redirect treated as successful delivery")
	}
}

func ExampleClient_Publish() {
	server := httptest.NewServer(connect.NewUnaryHandler(rpc.NotificationPublisherServicePublishProcedure,
		func(_ context.Context, req *connect.Request[notify.Event]) (*connect.Response[notify.DeliveryStatus], error) {
			return connect.NewResponse(&notify.DeliveryStatus{EventId: req.Msg.EventId, Published: int32(len(req.Msg.Recipients))}), nil
		}))
	defer server.Close()
	client, err := notify.New(server.URL, "test-source-token")
	if err != nil {
		panic(err)
	}
	payload := []byte(`{"content":{"body":"По новому расписанию встреча начнётся в 14:00.","title":"Перенос встречи","category":"meetings"},"event_id":"meeting:42:rescheduled:2","recipients":["00000000-0000-4000-8000-000000000001"]}`)
	var message notify.Event
	if err := json.Unmarshal(payload, &message); err != nil {
		panic(err)
	}
	status, err := client.Publish(context.Background(), &message)
	if err != nil {
		panic(err)
	}
	fmt.Println(status.EventId, status.Published)
	// Output: meeting:42:rescheduled:2 1
}
