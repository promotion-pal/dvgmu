package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/file/internal/domain/models"
	"dvgmu/file/internal/service"
	"dvgmu/file/internal/storage"
	"fesmu/contract/file/entity"
	fileenum "fesmu/contract/file/enum"
	filepb "fesmu/contract/file/service"
	"fesmu/contract/file/service/serviceconnect"
)

type Controller struct {
	serviceconnect.UnimplementedFileServiceHandler
	svc           *service.Service
	repo          *storage.Repository
	gatewaySecret string
	internalToken string
}

func New(svc *service.Service, repo *storage.Repository, secret, internalToken string) *Controller {
	return &Controller{svc: svc, repo: repo, gatewaySecret: secret, internalToken: internalToken}
}

func (c *Controller) GenerateDocument(ctx context.Context, req *connect.Request[filepb.GenerateDocumentRequest]) (*connect.Response[filepb.GenerateDocumentResponse], error) {
	actor, err := c.authorize(req.Header(), req.Msg.GetUserId(), true)
	if err != nil {
		return nil, err
	}
	if actor != req.Msg.GetUserId() && !canManage(req.Header()) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("недостаточно прав для выпуска справки другому пользователю"))
	}
	if req.Msg.GetDocumentRequestId() > 0 && !canManage(req.Header()) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("только деканат может выполнить заявку"))
	}
	if requestID := req.Msg.GetDocumentRequestId(); requestID > 0 {
		if err := c.svc.ValidateDocumentRequest(ctx, requestID, req.Msg.GetUserId(), fileenum.DocumentType(req.Msg.GetType())); err != nil {
			return nil, connect.NewError(connect.CodeFailedPrecondition, err)
		}
	}
	item, err := c.svc.Generate(ctx, req.Msg.GetUserId(), fileenum.DocumentType(req.Msg.GetType()))
	if err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, err)
	}
	if requestID := req.Msg.GetDocumentRequestId(); requestID > 0 {
		if err := c.svc.CompleteDocumentRequest(ctx, requestID, req.Msg.GetUserId(), fileenum.DocumentType(req.Msg.GetType())); err != nil {
			return nil, connect.NewError(connect.CodeFailedPrecondition, err)
		}
	}
	return connect.NewResponse(&filepb.GenerateDocumentResponse{File: item.ToProto()}), nil
}
func (c *Controller) GenerateTemplateDocumentInternal(ctx context.Context, req *connect.Request[filepb.GenerateTemplateDocumentInternalRequest]) (*connect.Response[filepb.GenerateDocumentResponse], error) {
	if c.internalToken == "" || subtle.ConstantTimeCompare([]byte(req.Header().Get("X-Internal-Service-Token")), []byte(c.internalToken)) != 1 {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("internal service token required"))
	}
	tables := make(map[string][][]string)
	for _, row := range req.Msg.GetRows() {
		section := strings.TrimSpace(row.GetSection())
		if section == "" {
			section = "rows"
		}
		tables[section] = append(tables[section], row.GetCells())
	}
	item, err := c.svc.GenerateTemplateDocument(ctx, req.Msg.GetUserId(), fileenum.DocumentType(req.Msg.GetType()), req.Msg.GetFields(), tables)
	if err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, err)
	}
	return connect.NewResponse(&filepb.GenerateDocumentResponse{File: item.ToProto()}), nil
}

func (c *Controller) TestImageSaveInternal(ctx context.Context, req *connect.Request[filepb.TestImageSaveInternalRequest]) (*connect.Response[filepb.GenerateDocumentResponse], error) {
	if c.internalToken == "" || subtle.ConstantTimeCompare([]byte(req.Header().Get("X-Internal-Service-Token")), []byte(c.internalToken)) != 1 {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("internal service token required"))
	}
	item, err := c.svc.SaveTestImage(ctx, req.Msg.GetOwnerUserId(), req.Msg.GetFileName(), req.Msg.GetContent())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	return connect.NewResponse(&filepb.GenerateDocumentResponse{File: item.ToProto()}), nil
}

func (c *Controller) TestImagesFetchInternal(ctx context.Context, req *connect.Request[filepb.TestImagesFetchInternalRequest]) (*connect.Response[filepb.TestImagesFetchInternalResponse], error) {
	if c.internalToken == "" || subtle.ConstantTimeCompare([]byte(req.Header().Get("X-Internal-Service-Token")), []byte(c.internalToken)) != 1 {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("internal service token required"))
	}
	images, err := c.svc.FetchTestImages(ctx, req.Msg.GetFileIds())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	response := &filepb.TestImagesFetchInternalResponse{Images: make([]*filepb.TestImageData, 0, len(images))}
	for _, item := range images {
		response.Images = append(response.Images, &filepb.TestImageData{FileId: item.FileID, MimeType: item.MimeType, Content: item.Content, OwnerUserId: item.OwnerUserID})
	}
	return connect.NewResponse(response), nil
}

func (c *Controller) FetchUserDocuments(ctx context.Context, req *connect.Request[filepb.FetchUserDocumentsRequest]) (*connect.Response[filepb.FetchUserDocumentsResponse], error) {
	actor, err := c.authorize(req.Header(), req.Msg.GetUserId(), false)
	if err != nil {
		return nil, err
	}
	if actor != req.Msg.GetUserId() && !canManage(req.Header()) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("недостаточно прав для просмотра файлов пользователя"))
	}
	items, err := c.svc.Fetch(ctx, req.Msg.GetUserId())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := &filepb.FetchUserDocumentsResponse{}
	for _, item := range items {
		out.Files = append(out.Files, item.ToProto())
	}
	return connect.NewResponse(out), nil
}
func (c *Controller) DownloadDocument(ctx context.Context, req *connect.Request[filepb.DownloadDocumentRequest], stream *connect.ServerStream[filepb.DownloadDocumentResponse]) error {
	if _, err := c.authorize(req.Header(), 0, false); err != nil {
		return err
	}
	item, data, err := c.svc.Download(ctx, req.Msg.GetId())
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if item == nil {
		return connect.NewError(connect.CodeNotFound, errors.New("файл не найден"))
	}
	actor, _ := strconv.ParseInt(req.Header().Get("X-Authenticated-User-ID"), 10, 64)
	if item.Type == fileenum.DocumentType_DOCUMENT_TYPE_USER_IMPORT_SOURCE {
		if item.UserID != actor {
			return connect.NewError(connect.CodePermissionDenied, errors.New("исходный файл импорта доступен только загрузившему его администратору"))
		}
	} else if item.UserID != actor && !canManage(req.Header()) {
		return connect.NewError(connect.CodePermissionDenied, errors.New("недостаточно прав для скачивания файла"))
	}
	for len(data) > 0 {
		size := 32 * 1024
		if len(data) < size {
			size = len(data)
		}
		if err := stream.Send(&filepb.DownloadDocumentResponse{ChunkContent: data[:size]}); err != nil {
			return err
		}
		data = data[size:]
	}
	return nil
}
func (c *Controller) authorize(h http.Header, target int64, allowInternal bool) (int64, error) {
	if allowInternal && c.gatewaySecret != "" && subtle.ConstantTimeCompare([]byte(h.Get("X-Gateway-Secret")), []byte(c.gatewaySecret)) != 1 {
		return 0, connect.NewError(connect.CodeUnauthenticated, errors.New("gateway identity required"))
	}
	if c.gatewaySecret == "" || subtle.ConstantTimeCompare([]byte(h.Get("X-Gateway-Secret")), []byte(c.gatewaySecret)) != 1 {
		return 0, connect.NewError(connect.CodeUnauthenticated, errors.New("gateway identity required"))
	}
	id, err := strconv.ParseInt(h.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || id < 1 {
		return 0, connect.NewError(connect.CodeUnauthenticated, errors.New("authenticated user_id required"))
	}
	if target > 0 && target != id && !canManage(h) {
		return id, connect.NewError(connect.CodePermissionDenied, errors.New("access denied"))
	}
	return id, nil
}
func canManage(h http.Header) bool {
	if strings.Contains(h.Get("X-Authenticated-Roles"), "USER_ROLE_ADMIN") {
		return true
	}
	for _, p := range strings.Split(h.Get("X-Authenticated-Permissions"), ",") {
		if strings.TrimSpace(p) == "USER_PERMISSION_DEAN_STUDENTS_VIEW" {
			return true
		}
	}
	return false
}

func (c *Controller) DocumentRequestCreate(ctx context.Context, req *connect.Request[filepb.DocumentRequestCreateRequest]) (*connect.Response[filepb.DocumentRequestCreateResponse], error) {
	actor, err := c.authorize(req.Header(), 0, false)
	if err != nil {
		return nil, err
	}
	request, err := c.svc.CreateDocumentRequest(ctx, actor, fileenum.DocumentType(req.Msg.GetType()), req.Msg.GetQuantity())
	if err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, err)
	}
	return connect.NewResponse(&filepb.DocumentRequestCreateResponse{Request: request.ToProto()}), nil
}

func (c *Controller) DocumentRequestFetchMine(ctx context.Context, req *connect.Request[filepb.DocumentRequestFetchMineRequest]) (*connect.Response[filepb.DocumentRequestFetchResponse], error) {
	actor, err := c.authorize(req.Header(), 0, false)
	if err != nil {
		return nil, err
	}
	requests, err := c.svc.FetchDocumentRequests(ctx, actor)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&filepb.DocumentRequestFetchResponse{Requests: documentRequestsToProto(requests)}), nil
}

func (c *Controller) DocumentRequestFetchAll(ctx context.Context, req *connect.Request[filepb.DocumentRequestFetchAllRequest]) (*connect.Response[filepb.DocumentRequestFetchResponse], error) {
	if _, err := c.authorize(req.Header(), 0, false); err != nil {
		return nil, err
	}
	if !canManage(req.Header()) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("доступ только деканату"))
	}
	requests, err := c.svc.FetchDocumentRequests(ctx, 0)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&filepb.DocumentRequestFetchResponse{Requests: documentRequestsToProto(requests)}), nil
}

func (c *Controller) DocumentRequestSetStatus(ctx context.Context, req *connect.Request[filepb.DocumentRequestSetStatusRequest]) (*connect.Response[filepb.DocumentRequestSetStatusResponse], error) {
	if _, err := c.authorize(req.Header(), 0, false); err != nil {
		return nil, err
	}
	if !canManage(req.Header()) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("доступ только деканату"))
	}
	request, err := c.svc.SetDocumentRequestStatus(ctx, req.Msg.GetId(), req.Msg.GetStatus())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	if request == nil {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("заявка не найдена"))
	}
	return connect.NewResponse(&filepb.DocumentRequestSetStatusResponse{Request: request.ToProto()}), nil
}

func (c *Controller) GetStudyCertificateTemplate(ctx context.Context, req *connect.Request[filepb.GetStudyCertificateTemplateRequest]) (*connect.Response[filepb.StudyCertificateTemplateResponse], error) {
	if _, err := c.authorize(req.Header(), 0, false); err != nil {
		return nil, err
	}
	if !canManage(req.Header()) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("доступ только деканату"))
	}
	content, err := c.svc.GetStudyCertificateTemplate(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&filepb.StudyCertificateTemplateResponse{Content: content}), nil
}

func (c *Controller) SaveStudyCertificateTemplate(ctx context.Context, req *connect.Request[filepb.SaveStudyCertificateTemplateRequest]) (*connect.Response[filepb.StudyCertificateTemplateResponse], error) {
	if _, err := c.authorize(req.Header(), 0, false); err != nil {
		return nil, err
	}
	if !canManage(req.Header()) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("доступ только деканату"))
	}
	if err := c.svc.SaveStudyCertificateTemplate(ctx, req.Msg.GetContent()); err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	return connect.NewResponse(&filepb.StudyCertificateTemplateResponse{Content: req.Msg.GetContent()}), nil
}

func documentRequestsToProto(requests []models.DocumentRequest) []*entity.DocumentRequest {
	result := make([]*entity.DocumentRequest, 0, len(requests))
	for _, request := range requests {
		result = append(result, request.ToProto())
	}
	return result
}
