package center

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
)

func testEvent(id string, ids ...string) *pb.Event {
	return &pb.Event{EventId: id, Recipients: ids, Content: &pb.Content{
		Category: "testing", Title: "Встреча", Body: "Встреча перенесена в аудиторию 201.", Important: true, RequireAck: true,
		ActionLabel: "Открыть", ActionPath: "/lk/notifications?test=1",
	}}
}

func testSource(t *testing.T) context.Context {
	t.Helper()
	return withSource(t.Context(), Source{Name: "example", Categories: []string{"testing", "events"}})
}

func TestPublishChecksFieldsAndAudienceBeforeWriting(t *testing.T) {
	c := &Center{}
	for _, mutate := range []func(*pb.Event){
		func(e *pb.Event) { e.EventId = "different key" },
		func(e *pb.Event) { e.Content = nil },
		func(e *pb.Event) { e.Content.Title = strings.Repeat("а", 161) },
		func(e *pb.Event) { e.Content.Title = "Новая строка\n" },
		func(e *pb.Event) { e.Content.Body = " \r\n " },
		func(e *pb.Event) { e.Content.Body = strings.Repeat("а", 8001) },
		func(e *pb.Event) { e.Content.Important = false },
		func(e *pb.Event) { e.Content.ActionLabel = "" },
		func(e *pb.Event) { e.Content.DueAt, e.Content.ExpiresAt = 101, 100 },
		func(e *pb.Event) { e.Recipients = []string{"invalid"} },
		func(e *pb.Event) { e.Recipients = make([]string, 201) },
	} {
		e := testEvent("abc:1", campaignOwner)
		mutate(e)
		if _, err := c.Publish(testSource(t), connect.NewRequest(e)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("invalid event %s accepted: %v", e.EventId, err)
		}
	}
	if _, err := c.Publish(t.Context(), connect.NewRequest(testEvent("valid", campaignOwner))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	if _, err := c.PublishBatch(testSource(t), connect.NewRequest(&pb.Events{})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	for _, path := range []string{"https://example.test/lk", "//example.test", "/lk/%2e%2e/path", "/lk/%2fother", "/lk/../", "/lk/%5c", "/lk/\n", "/lk2", "/lk/%252e", "/cabinet/other"} {
		if validActionPath(path) {
			t.Errorf("accepted %q", path)
		}
	}
	if !validActionPath("/cabinet") || !validActionPath("/lk/notifications?id=45") {
		t.Fatal("valid portal paths rejected")
	}
}

func TestPublishConcurrentRetryAndAtomicBatch(t *testing.T) {
	c, dir, _ := campaignSetup(t, 3)
	ctx := testSource(t)
	a, b := dir.ids[0], dir.ids[1]
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			got, err := c.Publish(ctx, connect.NewRequest(testEvent("z", a, b, a, strings.ToUpper(a))))
			if err != nil || got.Msg.Published != 2 || got.Msg.EmailSkipped != 2 {
				t.Errorf("unexpected publication %v: %v", got, err)
			}
		})
	}
	wg.Wait()
	changed := testEvent("z", a)
	changed.Content.Title = "Изменили название"
	badBatch := &pb.Events{Events: []*pb.Event{testEvent("a", a), changed}}
	if _, err := c.PublishBatch(ctx, connect.NewRequest(badBatch)); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("content replacement: %v", err)
	}
	if _, err := c.GetDeliveryStatus(ctx, connect.NewRequest(&pb.EventKey{EventId: "a"})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("partial batch persisted: %v", err)
	}
	got, err := c.PublishBatch(ctx, connect.NewRequest(&pb.Events{Events: []*pb.Event{testEvent("z", dir.ids[2]), testEvent("a", a)}}))
	if err != nil || len(got.Msg.Results) != 2 || got.Msg.Results[0].Published != 3 || got.Msg.Results[1].EventId != "a" {
		t.Fatal(got, err)
	}
	for _, source := range []Source{{Name: "other", Categories: []string{"testing"}}, {Name: "example", Categories: []string{"wrong"}}} {
		if _, err := c.Resolve(withSource(ctx, source), connect.NewRequest(&pb.EventKey{EventId: "z"})); connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("cross-source resolve: %v", err)
		}
	}
	if _, err := c.Publish(ctx, connect.NewRequest(testEvent("absent", campaignOwner))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("unknown user: %v", err)
	}
	expired := testEvent("expired", a)
	expired.Content.ExpiresAt = time.Now().Unix() - 1
	if _, err := c.Publish(ctx, connect.NewRequest(expired)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("expired: %v", err)
	}
}

func TestPublishOnlyQueuesOptedInEmailAndResolveHidesAction(t *testing.T) {
	c, dir, _ := campaignSetup(t, 3)
	c.categories = []string{"testing", "testing"}
	ctx := testSource(t)
	user := withUser(t.Context(), dir.ids[0])
	prefs, err := c.GetPreferences(user, connect.NewRequest(&pb.Empty{}))
	if err != nil || len(prefs.Msg.EmailCategories) != 0 || strings.Join(prefs.Msg.AvailableCategories, ",") != "announcements,testing" {
		t.Fatal(prefs, err)
	}
	if _, err := c.UpdatePreferences(user, connect.NewRequest(&pb.Preferences{EmailCategories: []string{"testing", "testing"}})); err != nil {
		t.Fatal(err)
	}
	if _, err := c.UpdatePreferences(user, connect.NewRequest(&pb.Preferences{EmailCategories: []string{"unknown"}})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	e := testEvent("deadline", dir.ids[0], dir.ids[1])
	e.Content.ExpiresAt = time.Now().Unix() + 3600
	e.Content.DueAt = e.Content.ExpiresAt - 60
	got, err := c.Publish(ctx, connect.NewRequest(e))
	if err != nil || got.Msg.EmailPending != 1 || got.Msg.EmailSkipped != 1 {
		t.Fatal(got, err)
	}
	key := connect.NewRequest(&pb.EventKey{EventId: e.EventId})
	for range 2 {
		got, err = c.Resolve(ctx, key)
		if err != nil || got.Msg.Published != 2 || got.Msg.EmailSkipped != 2 {
			t.Fatal(got, err)
		}
	}
	e.Recipients = dir.ids
	got, err = c.Publish(ctx, connect.NewRequest(e))
	if err != nil || got.Msg.Published != 2 || got.Msg.EmailPending != 0 {
		t.Fatal(got, err)
	}
	page, err := c.List(user, connect.NewRequest(&pb.InboxQuery{}))
	if err != nil || len(page.Msg.Items) != 1 || page.Msg.Counts.PendingAck != 0 {
		t.Fatal(page, err)
	}
	item := page.Msg.Items[0]
	if item.ResolvedAt == 0 || item.Content.ActionPath != "" || item.Content.ActionLabel != "" || item.Content.ExpiresAt != e.Content.ExpiresAt {
		t.Fatal(item)
	}
	if _, err := c.Acknowledge(user, connect.NewRequest(&pb.NoticeKey{Id: item.Id})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal(err)
	}
	if _, err := c.Publish(ctx, connect.NewRequest(testEvent("future", dir.ids[0]))); err != nil {
		t.Fatal(err)
	}
	if _, err := c.UpdatePreferences(user, connect.NewRequest(&pb.Preferences{})); err != nil {
		t.Fatal(err)
	}
	got, err = c.GetDeliveryStatus(ctx, connect.NewRequest(&pb.EventKey{EventId: "future"}))
	if err != nil || got.Msg.EmailSkipped != 1 {
		t.Fatal(got, err)
	}
}

func TestPublishSerializesInboxBeforeAllocatingIDs(t *testing.T) {
	c, dir, _ := campaignSetup(t, 2)
	a, b := dir.ids[0], dir.ids[1]
	ctx := withUser(t.Context(), a)
	tx := c.db.Begin()
	defer tx.Rollback()
	if _, err := publish(tx, "portal", testEvent("campaign:1", a)); err != nil {
		t.Fatal(err)
	}
	batch := connect.NewRequest(&pb.Events{Events: []*pb.Event{testEvent("first", b), testEvent("second", strings.ToUpper(a))}})
	// A second publisher must wait for the other transaction to commit,
	// otherwise its higher ID can become visible in the inbox first.
	waiting := *c
	waiting.db = c.db.Begin()
	defer waiting.db.Rollback()
	if err := waiting.db.Exec("SET LOCAL lock_timeout='250ms'").Error; err != nil {
		t.Fatal(err)
	}
	_, err := waiting.PublishBatch(testSource(t), batch)
	var dbErr interface{ SQLState() string }
	if !errors.As(err, &dbErr) || dbErr.SQLState() != "55P03" {
		t.Fatalf("concurrent batch should wait for the inbox: %v", err)
	}
	// nextval is not rolled back. Even the batch's first, unrelated event
	// must not have allocated its ID while a later recipient was blocked.
	var lastID int64
	if err := tx.Raw("SELECT last_value FROM notifications_id_seq").Row().Scan(&lastID); err != nil || lastID != 1 {
		t.Fatalf("batch allocated an ID before locking every inbox: %d, %v", lastID, err)
	}
	if err := tx.Commit().Error; err != nil {
		t.Fatal(err)
	}
	first, err := c.List(ctx, connect.NewRequest(&pb.InboxQuery{}))
	if err != nil || len(first.Msg.Items) != 1 {
		t.Fatal(first, err)
	}
	if _, err := c.PublishBatch(testSource(t), batch); err != nil {
		t.Fatal(err)
	}
	counts, err := c.MarkAllRead(ctx, connect.NewRequest(&pb.ReadThrough{ThroughId: first.Msg.Counts.LatestId}))
	if err != nil || counts.Msg.Unread != 1 || counts.Msg.PendingAck != 2 {
		t.Fatal(counts, err)
	}
}
