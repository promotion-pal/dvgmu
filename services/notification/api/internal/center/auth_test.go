package center

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
)

func TestCredentialsIsolatePortalLegacyAndSources(t *testing.T) {
	const portal = "test-portal-token"
	const publisher = "test-publisher-token"
	const raw = `[{"name":"demo","token":"test-publisher-token","operations":["Publish"],"categories":["test"]}]`
	for _, bad := range []string{
		"not json", strings.Replace(raw, publisher, portal, 1), strings.Replace(raw, "demo", "portal", 1),
		strings.Replace(raw, `"test"`, `"announcements"`, 1), strings.Replace(raw, "Publish", "All", 1),
		strings.Replace(raw, `"Publish"`, "", 1),
	} {
		if _, err := NewCredentials(slog.Default(), portal, "", bad); err == nil {
			t.Errorf("accepted invalid source: %s", bad)
		}
	}
	creds, err := NewCredentials(slog.Default(), portal, "", raw)
	if err != nil {
		t.Fatal(err)
	}
	c := &Center{}
	mux := http.NewServeMux()
	mux.Handle(rpc.NewNotificationInboxServiceHandler(c, creds.Portal()))
	mux.Handle(rpc.NewNotificationServiceHandler(rpc.UnimplementedNotificationServiceHandler{}, creds.Legacy()))
	mux.Handle(rpc.NewNotificationPublisherServiceHandler(c, creds.Publisher()))
	server := httptest.NewServer(mux)
	defer server.Close()
	client := rpc.NewNotificationPublisherServiceClient(server.Client(), server.URL)
	for _, token := range []string{"", portal, publisher} {
		request := connect.NewRequest(&pb.EventKey{EventId: "other"})
		request.Header().Set("Authorization", "Bearer "+token)
		_, err = client.Resolve(t.Context(), request)
		want := connect.CodeUnauthenticated
		if token == publisher {
			want = connect.CodePermissionDenied
		}
		if connect.CodeOf(err) != want {
			t.Fatalf("Resolve: %v", err)
		}
	}
	publishReq := connect.NewRequest(testEvent("check", campaignOwner))
	publishReq.Header().Set("Authorization", "Bearer "+publisher)
	if _, err = client.Publish(t.Context(), publishReq); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("unexpected category: %v", err)
	}
	inbox := rpc.NewNotificationInboxServiceClient(server.Client(), server.URL)
	for _, key := range []struct{ token, uuid string }{{publisher, campaignOwner}, {portal, ""}, {portal, "bad"}} {
		r := connect.NewRequest(&pb.Empty{})
		r.Header().Set("Authorization", "Bearer "+key.token)
		r.Header().Set("X-Notification-User", key.uuid)
		if _, err = inbox.UnreadCount(t.Context(), r); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("inbox: %v", err)
		}
	}
	r := connect.NewRequest(&pb.NotificationSendRequest{})
	r.Header().Set("Authorization", "Bearer "+portal)
	_, err = rpc.NewNotificationServiceClient(server.Client(), server.URL).NotificationSend(t.Context(), r)
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("legacy: %v", err)
	}
}
