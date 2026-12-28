package inbox

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const alice = "ea1340b3-fda0-4011-8c11-b52244dc62df"
const bob = "ba1340b3-fda0-4011-8c11-b52244dc62df"

func forUser[T any](user string, m *T) *connect.Request[T] {
	req := connect.NewRequest(m)
	req.Header().Set("Authorization", "Bearer read")
	req.Header().Set("X-Inbox-User", user)
	return req
}

func TestInboxAuthentication(t *testing.T) {
	s := &Server{Reader: "read", Publishers: map[string]string{"certificates": "write"}}
	if _, err := s.UnreadFetch(t.Context(), connect.NewRequest(&pb.UnreadRequest{})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	if _, err := s.Publish(t.Context(), forUser(alice, &pb.PublishRequest{Kind: pb.InboxKind_INBOX_KIND_CERTIFICATE_READY})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	req := connect.NewRequest(&pb.PublishRequest{Kind: pb.InboxKind_INBOX_KIND_TASK_RESULT})
	req.Header().Set("Authorization", "Bearer write")
	if _, err := s.Publish(t.Context(), req); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
}

func TestInboxPostgres(t *testing.T) {
	dsn := os.Getenv("NOTIFICATION_TEST_DSN")
	if dsn == "" {
		t.Skip("set NOTIFICATION_TEST_DSN to an isolated inbox database")
	}
	db, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := t.Context()
	defer db.ExecContext(context.Background(), "DELETE FROM inbox WHERE recipient IN ($1,$2)", alice, bob)
	s := &Server{DB: db, Reader: "read", Publishers: map[string]string{"certificates": "write"}}
	mux := http.NewServeMux()
	s.Mount(mux)
	server := httptest.NewServer(mux)
	defer server.Close()
	pub := rpc.NewInboxPublisherServiceClient(server.Client(), server.URL)
	client := rpc.NewInboxServiceClient(server.Client(), server.URL)
	send := func(user string, n int) int64 {
		req := connect.NewRequest(&pb.PublishRequest{RecipientUuid: user, Kind: pb.InboxKind_INBOX_KIND_CERTIFICATE_READY, EventKey: fmt.Sprint("ready:", n), TargetId: fmt.Sprint(n), OccurredAt: timestamppb.New(time.Now().Add(-time.Duration(n) * time.Hour))})
		req.Header().Set("Authorization", "Bearer write")
		r, err := pub.Publish(ctx, req)
		if err != nil {
			t.Error(err)
			return 0
		}
		return r.Msg.Id
	}
	other := send(bob, 1)
	first := send(alice, 1)
	var group sync.WaitGroup
	for i := range 10 {
		group.Go(func() {
			if send(alice, 1) != first {
				t.Errorf("duplicate %d", i)
			}
		})
	}
	group.Wait()
	for i := 2; i <= 7; i++ {
		send(alice, i)
	}
	page := func(before int64, unread bool) *pb.InboxPage {
		res, err := client.InboxFetch(ctx, forUser(alice, &pb.InboxFetchRequest{BeforeId: before, UnreadOnly: unread, Limit: 5}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	top := page(0, false)
	if len(top.Items) != 5 || top.Unread != 7 || top.NextBeforeId == 0 || top.ThroughId != top.Items[0].Id {
		t.Fatal(top)
	}
	late := send(alice, 8)
	tail := page(top.NextBeforeId, false)
	if len(tail.Items) != 2 || tail.Items[1].Id != first || tail.NextBeforeId != 0 || tail.Items[0].Id >= top.NextBeforeId {
		t.Fatal(tail)
	}
	if _, err := client.MarkRead(ctx, forUser(alice, &pb.MarkReadRequest{Id: other})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatal("cross-account read", err)
	}
	for range 2 {
		c, err := client.MarkRead(ctx, forUser(alice, &pb.MarkReadRequest{Id: first}))
		if err != nil || c.Msg.Unread != 7 {
			t.Fatal(c, err)
		}
	}
	if send(alice, 1) != first {
		t.Fatal("lost idempotency")
	}
	if p := page(0, true); p.Unread != 7 {
		t.Fatal(p)
	}
	res, err := client.MarkAllRead(ctx, forUser(alice, &pb.MarkAllReadRequest{ThroughId: top.ThroughId}))
	if err != nil || res.Msg.Unread != 1 {
		t.Fatal(res, err)
	}
	if p := page(0, true); len(p.Items) != 1 || p.Items[0].Id != late {
		t.Fatal(p)
	}
	if p := page(0, false); p.Items[1].ReadAt == nil || p.Items[0].ReadAt != nil {
		t.Fatal(p)
	}
	b, err := client.UnreadFetch(ctx, forUser(bob, &pb.UnreadRequest{}))
	if err != nil || b.Msg.Unread != 1 {
		t.Fatal(b, err)
	}
}

func TestArchive(t *testing.T) {
	dsn := os.Getenv("NOTIFICATION_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable PostgreSQL")
	}
	db, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	defer db.Exec("DELETE FROM inbox WHERE recipient IN ($1,$2)", alice, bob)
	ctx := t.Context()
	s := &Server{DB: db, Reader: "read", Publishers: map[string]string{"schedula": "write"}}
	send := func(user, key string, deadline time.Time) int64 {
		t.Helper()
		req := connect.NewRequest(&pb.PublishRequest{RecipientUuid: user, Kind: pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE, EventKey: key, TargetId: key, CurrentSlot: "Занятие", OccurredAt: timestamppb.Now(), ArchiveAt: timestamppb.New(deadline)})
		req.Header().Set("Authorization", "Bearer write")
		r, err := s.Publish(ctx, req)
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg.Id
	}
	past, future := time.Now().Add(-time.Hour), time.Now().Add(time.Hour)
	old := send(alice, "old", past)
	send(bob, "private", past)
	next := send(alice, "ended", past)
	active := send(alice, "today", future)
	if send(alice, "old", future) != old {
		t.Fatal("duplicate revived")
	}
	fetch := func(archived bool, before int64) *pb.InboxPage {
		t.Helper()
		p, err := s.InboxFetch(ctx, forUser(alice, &pb.InboxFetchRequest{Archived: archived, Limit: 1, BeforeId: before}))
		if err != nil || len(p.Msg.Items) != 1 || p.Msg.Unread != 1 || p.Msg.ThroughId != active || p.Msg.NextArchiveAt == nil {
			t.Fatal(err, p)
		}
		return p.Msg
	}
	if p := fetch(false, 0); p.Items[0].Id != active || p.NextBeforeId != 0 {
		t.Fatal(p)
	}
	head := fetch(true, 0)
	if head.Items[0].Id != next || head.NextBeforeId != next || fetch(true, next).Items[0].Id != old {
		t.Fatal(head)
	}
	if _, err := s.MarkAllRead(ctx, forUser(alice, &pb.MarkAllReadRequest{ThroughId: active})); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("UPDATE inbox SET archive_at=now() WHERE id=$1", active); err != nil {
		t.Fatal(err)
	}
	count, err := s.UnreadFetch(ctx, forUser(alice, &pb.UnreadRequest{}))
	if err != nil || count.Msg.Unread != 0 || count.Msg.NextArchiveAt != nil {
		t.Fatal(err, count)
	}
	p, err := s.InboxFetch(ctx, forUser(alice, &pb.InboxFetchRequest{Archived: true}))
	if err != nil || len(p.Msg.Items) != 3 || p.Msg.Items[0].ReadAt == nil || p.Msg.Items[1].ReadAt != nil || p.Msg.Items[2].ReadAt != nil {
		t.Fatal(err, p)
	}
	if _, err := s.InboxFetch(ctx, forUser(alice, &pb.InboxFetchRequest{Archived: true, UnreadOnly: true})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
}
