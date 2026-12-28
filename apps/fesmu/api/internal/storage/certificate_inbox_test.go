package storage

import (
	"context"
	"errors"
	"net/http"
	"os"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/modules/inbox"
	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
)

type stubPublisher struct {
	publish func(*pb.PublishRequest) error
}

func (s stubPublisher) Publish(_ context.Context, req *connect.Request[pb.PublishRequest]) (*connect.Response[pb.PublishResponse], error) {
	return connect.NewResponse(&pb.PublishResponse{}), s.publish(req.Msg)
}

func TestPaperInbox(t *testing.T) {
	db, _ := certificateTestDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	pool, err := db.DB()
	must(err)
	store := CertificateStorageNew(db).WithInbox(true)
	student := uuid.NewString()
	must(db.Exec(`INSERT INTO certificate_orders(student_mdm_id,student_name,service_id,service_name,version_id,status,ordered_by,delivery_method)
 SELECT 1,'student',73001,'Справка',17,1,'test',CASE WHEN i=6 THEN 'electronic' ELSE 'paper' END FROM generate_series(1,8) i`).Error)
	must(db.Exec(`INSERT INTO certificate_tasks(order_id,author) SELECT id,? FROM certificate_orders WHERE id<>7`, student).Error)
	now := time.Now().UTC().Truncate(time.Microsecond).Add(-time.Minute)
	must(CertificateStorageNew(db).CertificateOrderMarkReady(ctx, 8, "before pilot", now))
	for i := int64(1); i <= 7; i++ {
		at := now
		if i == 5 {
			at = now.AddDate(0, 0, -3)
		}
		must(store.CertificateOrderMarkReady(ctx, i, "first", at))
		must(store.CertificateOrderMarkReady(ctx, i, "again", now))
	}
	var count int64
	must(db.Raw("SELECT count(*) FROM inbox_outbox").Scan(&count).Error)
	if count != 10 {
		t.Fatal("reprint, electronic or unlinked order produced alerts", count)
	}
	var reminder time.Time
	must(db.Raw("SELECT occurred_at FROM inbox_outbox WHERE event_key='reminder:1'").Scan(&reminder).Error)
	if !reminder.Equal(now.AddDate(0, 0, 3)) {
		t.Fatal("reminder time", reminder)
	}
	must(store.ConfirmPaperPickup(ctx, 2, 1, "student", now))
	must(store.CertificateOrderMarkIssued(ctx, 3, "staff", uuid.NewString(), now))
	must(store.CertificateOrderCancel(ctx, 4, "reason", "clerk"))
	must(db.Raw("SELECT count(*) FROM inbox_outbox").Scan(&count).Error)
	if count != 5 {
		t.Fatal("pending jobs after pickup or cancellation", count)
	}
	var delivered sync.Map
	worker := inboxdelivery.Worker{DB: pool, Resolve: store.CertificateAlerts, Client: stubPublisher{func(msg *pb.PublishRequest) error {
		if msg.RecipientUuid != student {
			t.Errorf("wrong recipient %s", msg.RecipientUuid)
		}
		if _, dup := delivered.LoadOrStore(msg.EventKey, msg.Kind); dup {
			t.Errorf("duplicate %s", msg.EventKey)
		}
		return nil
	}}}
	var group sync.WaitGroup
	for range 2 {
		group.Go(func() {
			for {
				ok, err := worker.Next(ctx)
				if err != nil {
					t.Error(err)
					return
				}
				if !ok {
					return
				}
			}
		})
	}
	group.Wait()
	for key, kind := range map[string]pb.InboxKind{"refused:4": pb.InboxKind_INBOX_KIND_CERTIFICATE_REFUSED, "ready:1": pb.InboxKind_INBOX_KIND_CERTIFICATE_READY, "reminder:5": pb.InboxKind_INBOX_KIND_CERTIFICATE_REMINDER} {
		if v, _ := delivered.LoadAndDelete(key); v != kind {
			t.Fatalf("%s: %v", key, v)
		}
	}
	delivered.Range(func(key, value any) bool { t.Errorf("unexpected delivery %v", key); return true })
}

// Optional full path against a disposable notification service. Simulate loss
// of the first reply after the publisher has already committed.
func TestPaperInboxRPC(t *testing.T) {
	url := os.Getenv("INBOX_TEST_URL")
	if url == "" {
		t.Skip("set INBOX_TEST_URL, INBOX_TEST_WRITE and INBOX_TEST_READ")
	}
	db, _ := certificateTestDB(t)
	ctx := t.Context()
	student := uuid.NewString()
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	store := CertificateStorageNew(db).WithInbox(true)
	order := &models.CertificateOrder{StudentMdmID: 1, StudentName: "owner", ServiceID: 73001, ServiceName: "Справка", VersionID: 17, Copies: 1, Status: statusOrdered, OrderedBy: "student", TaskAuthor: student, DeliveryMethod: "paper"}
	if err = store.CertificateOrderCreate(ctx, order); err != nil {
		t.Fatal(err)
	}
	render := func(*models.CertificateOrder) ([]byte, error) { return []byte("%PDF-1.7"), nil }
	for range 2 {
		if _, err = store.CertificateOrderPrint(ctx, order, "clerk", time.Now().Add(-time.Second), render); err != nil {
			t.Fatal(err)
		}
	}
	writer := rpc.NewInboxPublisherServiceClient(http.DefaultClient, url)
	token := os.Getenv("INBOX_TEST_WRITE")
	w := inboxdelivery.Worker{DB: pool, Resolve: store.CertificateAlerts, Token: token, Pilot: map[string]bool{student: true}}
	lost := errors.New("response lost")
	w.Client = stubPublisher{func(m *pb.PublishRequest) error {
		req := connect.NewRequest(m)
		req.Header().Set("Authorization", "Bearer "+token)
		if _, err := writer.Publish(ctx, req); err != nil {
			return err
		}
		return lost
	}}
	if ok, err := w.Next(ctx); !ok || !errors.Is(err, lost) {
		t.Fatal(ok, err)
	}
	if res := db.Exec("UPDATE inbox_outbox SET retry_at=now() WHERE attempts=1 AND retry_at>now()"); res.Error != nil || res.RowsAffected != 1 {
		t.Fatal("missing retry", res.Error)
	}
	w.Client = writer
	if ok, err := w.Next(ctx); !ok || err != nil {
		t.Fatal(ok, err)
	}
	api := inbox.New(url, os.Getenv("INBOX_TEST_READ"), &auth.Interceptor{Access: map[string][]string{}})
	owner := auth.WithUser(ctx, &auth.User{UUID: student, Roles: []string{auth.RoleStudent}})
	other := auth.WithUser(ctx, &auth.User{UUID: uuid.NewString(), Roles: []string{auth.RoleStudent}})
	page := func(ctx context.Context) *pb.InboxPage {
		p, err := api.InboxFetch(ctx, connect.NewRequest(&pb.InboxFetchRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return p.Msg
	}
	first := page(owner)
	if len(first.Items) != 1 || first.Unread != 1 || page(other).Unread != 0 {
		t.Fatal("isolation or duplicate", first)
	}
	id := first.Items[0].Id
	if _, err := api.MarkRead(other, connect.NewRequest(&pb.MarkReadRequest{Id: id})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatal("another student can mark read", err)
	}
	if _, err := api.MarkRead(owner, connect.NewRequest(&pb.MarkReadRequest{Id: id})); err != nil {
		t.Fatal(err)
	}
	if p := page(owner); p.Unread != 0 || p.Items[0].ReadAt == nil {
		t.Fatal(p)
	}
	saved, err := store.CertificateOrderByID(ctx, order.ID)
	if err != nil || saved.Status != statusReady || saved.IssuedAt != nil {
		t.Fatal("reading must not confirm receipt", err)
	}
}
