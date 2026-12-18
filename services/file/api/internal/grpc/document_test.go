package grpc

import (
	"testing"

	"connectrpc.com/connect"
	"dvgmu/file/internal/service"
	servicepb "fesmu/contract/file/service"
)

func TestRenderDocumentInternalOnly(t *testing.T) {
	h := &FilesHandler{service: &service.FileService{}}
	req := connect.NewRequest(&servicepb.RenderDocumentRequest{Html: "<p>Проверка</p>", ValidateOnly: true})
	for _, token := range []string{"", "test"} {
		t.Setenv("DOCUMENT_RENDER_TOKEN", token)
		req.Header().Set("Authorization", "Bearer wrong")
		if _, err := h.RenderDocument(t.Context(), req); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("unexpected error: %v", err)
		}
	}
	req.Header().Set("Authorization", "Bearer test")
	if _, err := h.RenderDocument(t.Context(), req); err != nil {
		t.Fatal(err)
	}
}
