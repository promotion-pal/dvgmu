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

func authorizeDocumentRender(authorization string) error {
	token := os.Getenv("DOCUMENT_RENDER_TOKEN")
	if token == "" || subtle.ConstantTimeCompare([]byte(authorization), []byte("Bearer "+token)) != 1 {
		return connect.NewError(connect.CodePermissionDenied, errors.New("нет доступа к формированию документа"))
	}
	return nil
}

func (h *FilesHandler) RenderDocument(ctx context.Context, req *connect.Request[servicepb.RenderDocumentRequest]) (*connect.Response[servicepb.RenderDocumentResponse], error) {
	if err := authorizeDocumentRender(req.Header().Get("Authorization")); err != nil {
		return nil, err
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

func (h *FilesHandler) GetStudyCertificateValues(_ context.Context, req *connect.Request[servicepb.GetStudyCertificateValuesRequest]) (*connect.Response[servicepb.GetStudyCertificateValuesResponse], error) {
	if err := authorizeDocumentRender(req.Header().Get("Authorization")); err != nil {
		return nil, err
	}
	values, err := h.service.StudyCertificateValues(req.Msg.GetProfile())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	return connect.NewResponse(&servicepb.GetStudyCertificateValuesResponse{Values: values}), nil
}
