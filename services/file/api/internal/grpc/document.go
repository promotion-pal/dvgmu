package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"os"

	"connectrpc.com/connect"
	"dvgmu/file/internal/service"
	servicepb "fesmu/contract/file/service"
)

func (h *FilesHandler) RenderDocument(ctx context.Context, req *connect.Request[servicepb.RenderDocumentRequest]) (*connect.Response[servicepb.RenderDocumentResponse], error) {
	token := os.Getenv("DOCUMENT_RENDER_TOKEN")
	if token == "" || subtle.ConstantTimeCompare([]byte(req.Header().Get("Authorization")), []byte("Bearer "+token)) != 1 {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("нет доступа к формированию документа"))
	}
	pdf, err := h.service.RenderDocument(ctx, req.Msg)
	if errors.Is(err, service.ErrInvalidDocument) {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	if errors.Is(err, service.ErrRendererBusy) {
		return nil, connect.NewError(connect.CodeResourceExhausted, err)
	}
	if err != nil {
		h.log.Error("document rendering failed", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось сформировать PDF"))
	}
	return connect.NewResponse(&servicepb.RenderDocumentResponse{Content: pdf}), nil
}
