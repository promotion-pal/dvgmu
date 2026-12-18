package grpc

import (
	"log/slog"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
)

func TestListDocumentTemplatesCertificateServices(t *testing.T) {
	db := taskAccessDB(t)
	var ids []int64
	if err := db.Table("certificate_services").Order("service_id").Pluck("service_id", &ids).Error; err != nil {
		t.Fatal(err)
	}
	controller := DocumentTemplateController{
		Service: service.DocumentTemplates{DocumentTemplates: storage.DocumentTemplates{DB: db}},
		Log:     slog.Default(),
	}
	res, err := controller.ListDocumentTemplates(t.Context(), connect.NewRequest(&api.ListDocumentTemplatesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) == 0 || !slices.Equal(res.Msg.CertificateServiceIds, ids) {
		t.Fatalf("certificate services: got %v, want %v", res.Msg.CertificateServiceIds, ids)
	}
}
