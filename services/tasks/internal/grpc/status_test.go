package grpc

import (
	"log/slog"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
)

func TestCertificateStatusProtection(t *testing.T) {
	ctx := t.Context()
	controller := NewStatusController(service.NewStatusService(storage.NewStatusStorage(taskAccessDB(t))), slog.Default())
	requireProtected := func(t *testing.T, err error) {
		t.Helper()
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "журнал") {
			t.Fatalf("want journal status protection, got %v", err)
		}
	}
	list, err := controller.ListStatuses(ctx, connect.NewRequest(&api.ListStatusesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	expected := map[string]bool{
		"certificate-ready": false, "certificate-signature": false,
		"certificate-done": true, "certificate-refused": true,
	}
	for _, status := range list.Msg.Statuses {
		terminal, protected := expected[status.Code]
		if status.CertificateJournal != protected {
			t.Fatalf("wrong journal flag for %s", status.Code)
		}
		if !protected {
			continue
		}
		delete(expected, status.Code)
		t.Run(status.Code, func(t *testing.T) {
			for _, patch := range []*api.UpdateStatusRequest{
				{Id: status.Id, Code: proto.String("waiting-for-signature")},
				{Id: status.Id, Active: proto.Bool(false)},
				{Id: status.Id, Terminal: proto.Bool(!terminal)},
			} {
				_, err := controller.UpdateStatus(ctx, connect.NewRequest(patch))
				requireProtected(t, err)
			}
			_, err := controller.DeleteStatus(ctx, connect.NewRequest(&api.DeleteStatusRequest{Id: status.Id}))
			requireProtected(t, err)
			updated, err := controller.UpdateStatus(ctx, connect.NewRequest(&api.UpdateStatusRequest{
				Id: status.Id, Name: proto.String("Новое название"), SortOrder: proto.Int32(17), Color: proto.String("#336699"),
			}))
			if err != nil {
				t.Fatal(err)
			}
			got := updated.Msg.Status
			if !got.CertificateJournal || got.Code != status.Code || !got.GetActive() || got.GetTerminal() != terminal ||
				got.Name != "Новое название" || got.SortOrder != 17 || got.Color != "#336699" {
				t.Fatalf("unexpected status after safe update: %v", got)
			}
		})
	}
	if len(expected) != 0 {
		t.Fatalf("missing journal statuses: %v", expected)
	}

	_, err = controller.CreateStatus(ctx, connect.NewRequest(&api.CreateStatusRequest{Code: "certificate-signature", Name: "Подпись"}))
	requireProtected(t, err)
	ordinary, err := controller.CreateStatus(ctx, connect.NewRequest(&api.CreateStatusRequest{Code: "custom-status", Name: "Проверка"}))
	if err != nil {
		t.Fatal(err)
	}
	id := ordinary.Msg.Status.Id
	_, err = controller.UpdateStatus(ctx, connect.NewRequest(&api.UpdateStatusRequest{Id: id, Code: proto.String("certificate-signature")}))
	requireProtected(t, err)
	updated, err := controller.UpdateStatus(ctx, connect.NewRequest(&api.UpdateStatusRequest{
		Id: id, Code: proto.String("reviewed"), Active: proto.Bool(false), Terminal: proto.Bool(true),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got := updated.Msg.Status; got.CertificateJournal || got.Code != "reviewed" || got.GetActive() || !got.GetTerminal() {
		t.Fatalf("unexpected ordinary status: %v", got)
	}
	if _, err := controller.DeleteStatus(ctx, connect.NewRequest(&api.DeleteStatusRequest{Id: id})); err != nil {
		t.Fatal(err)
	}
}
