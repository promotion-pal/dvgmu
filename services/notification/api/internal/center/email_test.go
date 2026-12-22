package center

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/notification/internal/utils"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/notification/service"
)

type mailDirectory struct {
	mdmconnect.UserServiceClient
	address string
}

func (d mailDirectory) UserFetchByUUID(_ context.Context, r *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: &mdmentity.User{Uuid: r.Msg.Uuid, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Email: d.address}}), nil
}

type sendFunc func(context.Context, utils.Message) error

func (f sendFunc) Send(ctx context.Context, m utils.Message) error { return f(ctx, m) }

func mailSetup(t *testing.T) *Center {
	t.Helper()
	c := &Center{log: slog.Default(), db: testDB(t), users: mailDirectory{address: "person@example.invalid"}, portalURL: "https://portal.example.test"}
	if _, err := c.UpdatePreferences(withUser(t.Context(), campaignOwner), connect.NewRequest(&pb.Preferences{EmailCategories: []string{"announcements"}})); err != nil {
		t.Fatal(err)
	}
	e := testEvent("mail", campaignOwner)
	e.Content.Category = "announcements"
	if _, err := publish(c.db, "portal", e); err != nil {
		t.Fatal(err)
	}
	return c
}

func checkMail(t *testing.T, c *Center, status string) {
	t.Helper()
	var got string
	if err := c.db.Raw("SELECT email_status FROM notifications").Row().Scan(&got); err != nil || got != status {
		t.Fatalf("status: %q, want %s: %v", got, status, err)
	}
}

func TestSMTPReceiptSurvivesCancellation(t *testing.T) {
	for _, test := range []string{"shutdown", "unsubscribe", "both", "failed_and_cancelled"} {
		t.Run(test, func(t *testing.T) {
			c := mailSetup(t)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			calls := 0
			c.sender = sendFunc(func(_ context.Context, m utils.Message) error {
				calls++
				if m.Recipient != "person@example.invalid" || !strings.Contains(m.Body, "https://portal.example.test/lk/notifications?id=") || strings.Contains(m.Body, "аудиторию") || !strings.Contains(m.Subject, "ознакомление") {
					t.Fatalf("unsafe or incomplete mail: %+v", m)
				}
				if more, err := c.processEmail(ctx); err != nil || more {
					t.Fatalf("concurrent double send: %v %v", more, err)
				}
				if test != "shutdown" {
					_, err := c.UpdatePreferences(withUser(ctx, campaignOwner), connect.NewRequest(&pb.Preferences{}))
					if err != nil {
						t.Fatal(err)
					}
				}
				if test == "shutdown" || test == "both" {
					cancel()
				}
				if test == "failed_and_cancelled" {
					return errors.New("send failed")
				}
				return nil
			})
			if _, err := c.processEmail(ctx); err != nil || calls != 1 {
				t.Fatalf("send: %v (%d calls)", err, calls)
			}
			want := "sent"
			if test == "failed_and_cancelled" {
				want = "skipped"
			}
			checkMail(t, c, want)
		})
	}
}

func TestEmailRetryAndMissingAddress(t *testing.T) {
	c := mailSetup(t)
	c.sender = sendFunc(func(context.Context, utils.Message) error { return errors.New("offline") })
	for attempt := 1; attempt <= 6; attempt++ {
		if err := c.db.Exec("UPDATE notifications SET email_retry_at=now()").Error; err != nil {
			t.Fatal(err)
		}
		if worked, err := c.processEmail(t.Context()); err != nil || !worked {
			t.Fatal(worked, err)
		}
		if attempt < 6 {
			checkMail(t, c, "pending")
		}
		if worked, err := c.processEmail(t.Context()); err != nil || worked {
			t.Fatal("retried without backoff", err)
		}
	}
	checkMail(t, c, "failed")
	c = mailSetup(t)
	c.users = mailDirectory{}
	if worked, err := c.processEmail(t.Context()); err != nil || !worked {
		t.Fatal(worked, err)
	}
	checkMail(t, c, "skipped")
}
