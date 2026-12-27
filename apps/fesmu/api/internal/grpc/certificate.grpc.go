package grpc

import (
	"context"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/storage"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	"dvgmu/api/internal/service/packages/certificate"
	pb "fesmu/contract/fesmu/service/v1"
	tasks "fesmu/contract/tasks/service"
)

type CertificateHandler struct {
	Catalog *storage.CertificateStorage
	service *certificate.Service
}

func CertificateNewController(service *certificate.Service) *CertificateHandler {
	return &CertificateHandler{service: service}
}

func (h *CertificateHandler) CertificateOrder(
	ctx context.Context,
	req *connect.Request[pb.CertificateOrderRequest],
) (*connect.Response[pb.CertificateOrderResponse], error) {
	resp, err := h.service.CertificateOrder(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificateFetch(
	ctx context.Context,
	req *connect.Request[pb.CertificateFetchRequest],
) (*connect.Response[pb.CertificateFetchResponse], error) {
	resp, err := h.service.CertificateFetch(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificateIssue(
	ctx context.Context,
	req *connect.Request[pb.CertificateIssueRequest],
) (*connect.Response[pb.CertificateIssueResponse], error) {
	resp, err := h.service.CertificateIssue(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificateConfirmPickup(
	ctx context.Context,
	req *connect.Request[pb.CertificateIssueRequest],
) (*connect.Response[pb.CertificateIssueResponse], error) {
	resp, err := h.service.CertificateConfirmPickup(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificateMyFetch(
	ctx context.Context,
	req *connect.Request[pb.CertificateMyFetchRequest],
) (*connect.Response[pb.CertificateFetchResponse], error) {
	resp, err := h.service.CertificateMyFetch(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificatePrintFields(
	ctx context.Context,
	req *connect.Request[pb.CertificatePrintFieldsRequest],
) (*connect.Response[tasks.DocumentPrintFields], error) {
	resp, err := h.service.CertificatePrintFields(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificatePreview(
	ctx context.Context,
	req *connect.Request[pb.CertificatePrintRequest],
) (*connect.Response[pb.CertificatePrintResponse], error) {
	resp, err := h.service.CertificatePreview(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificatePrint(
	ctx context.Context,
	req *connect.Request[pb.CertificatePrintRequest],
) (*connect.Response[pb.CertificatePrintResponse], error) {
	resp, err := h.service.CertificatePrint(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

func (h *CertificateHandler) CertificateCancel(
	ctx context.Context,
	req *connect.Request[pb.CertificateCancelRequest],
) (*connect.Response[pb.CertificateCancelResponse], error) {
	resp, err := h.service.CertificateCancel(ctx, req.Msg)
	if err != nil {
		return nil, asConnect(err)
	}
	return connect.NewResponse(resp), nil
}

// asConnect keeps a Connect error's code (permission, not found...) and
// turns anything else into Internal.
func asConnect(err error) error {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return ce
	}
	return connect.NewError(connect.CodeInternal, err)
}

func (h *CertificateHandler) ListCatalog(w http.ResponseWriter, r *http.Request) {
	list, err := h.Catalog.Kinds(r.Context())
	if err != nil {
		w.WriteHeader(500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(list)
}

func (h *CertificateHandler) SaveKind(w http.ResponseWriter, r *http.Request) {
	var k models.CertificateKind
	if r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(&k) != nil {
		w.WriteHeader(400)
		return
	}
	k.Label = strings.TrimSpace(k.Label)
	if k.Label == "" || len([]rune(k.Label)) > 120 {
		w.WriteHeader(400)
		return
	}
	ok, err := h.Catalog.SaveKind(r.Context(), k)
	if err != nil {
		w.WriteHeader(500)
		return
	}
	if !ok {
		w.WriteHeader(409)
		return
	}
	w.WriteHeader(204)
}
