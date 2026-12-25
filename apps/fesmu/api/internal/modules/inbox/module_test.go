package inbox

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
)

func TestIdentityIsSessionOnly(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer gateway" || r.Header.Get("X-Inbox-User") != "session-user" || r.Header.Get("Cookie") != "" {
			t.Error("untrusted request headers")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"unread":"3"}`))
	}))
	defer upstream.Close()
	guard := &auth.Interceptor{Access: map[string][]string{}}
	m := New(upstream.URL, "gateway", guard)
	m.client = rpc.NewInboxServiceClient(upstream.Client(), upstream.URL, connect.WithProtoJSON())
	req := connect.NewRequest(&pb.UnreadRequest{})
	req.Header().Set("Cookie", "private")
	req.Header().Set("X-Inbox-User", "victim")
	req.Header().Set("Authorization", "Bearer forged")
	if _, err := m.UnreadFetch(t.Context(), req); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatal(err)
	}
	for _, role := range []string{auth.RoleAdmin, auth.RoleStudent} {
		ctx := auth.WithUser(t.Context(), &auth.User{UUID: "session-user", Roles: []string{role}})
		count, err := m.UnreadFetch(ctx, req)
		if err != nil || count.Msg.Unread != 3 {
			t.Fatal(count, err)
		}
	}
	mux := http.NewServeMux()
	m.Mount(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", rpc.InboxPublisherServicePublishProcedure, nil))
	if w.Code != 404 {
		t.Fatal("published internal endpoint", w.Code)
	}
}
