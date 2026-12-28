package grpc

import (
	"context"
	"errors"
	"log/slog"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

type DocumentTemplateController struct {
	Service   service.DocumentTemplates
	Applicant *access.ApplicantResolver
	Log       *slog.Logger
}

func (c *DocumentTemplateController) rpcError(err error) error {
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		return connect.NewError(connect.CodeNotFound, errors.New("шаблон не найден"))
	case errors.Is(err, storage.ErrTemplateServiceTaken):
		return connect.NewError(connect.CodeAlreadyExists, err)
	case errors.Is(err, storage.ErrTemplateServiceGone), errors.Is(err, storage.ErrJournalBinding):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, storage.ErrTemplateConflict):
		return connect.NewError(connect.CodeAborted, err)
	case connect.CodeOf(err) != connect.CodeUnknown, errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	default:
		c.Log.Error("document template operation failed", "error", err)
		return connect.NewError(connect.CodeInternal, errors.New("операция с шаблоном не выполнена"))
	}
}

func (c *DocumentTemplateController) ListDocumentTemplates(ctx context.Context, _ *connect.Request[api.ListDocumentTemplatesRequest]) (*connect.Response[api.ListDocumentTemplatesResponse], error) {
	list, err := c.Service.List(ctx)
	if err != nil {
		return nil, c.rpcError(err)
	}
	sources, err := c.Service.Sources(ctx)
	if err != nil {
		return nil, c.rpcError(err)
	}
	certificateIDs, err := c.Service.CertificateServiceIDs(ctx)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.ListDocumentTemplatesResponse{
		Templates: list, Sources: sources, CertificateServiceIds: certificateIDs,
	}), nil
}

func (c *DocumentTemplateController) respond(m *api.DocumentTemplate, err error) (*connect.Response[api.DocumentTemplate], error) {
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(m), nil
}

func (c *DocumentTemplateController) GetDocumentTemplate(ctx context.Context, req *connect.Request[api.GetDocumentTemplateRequest]) (*connect.Response[api.DocumentTemplate], error) {
	return c.respond(c.Service.Get(ctx, req.Msg.Id))
}

func (c *DocumentTemplateController) SaveDocumentTemplate(ctx context.Context, req *connect.Request[api.DocumentTemplate]) (*connect.Response[api.DocumentTemplate], error) {
	return c.respond(c.Service.Save(ctx, req.Msg))
}

func (c *DocumentTemplateController) PublishDocumentTemplate(ctx context.Context, req *connect.Request[api.PublishDocumentTemplateRequest]) (*connect.Response[api.DocumentTemplate], error) {
	actor, err := c.Applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if !actor.IsAdmin {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("требуется администратор"))
	}
	return c.respond(c.Service.Publish(ctx, req.Msg.Id, req.Msg.Revision, actor.ID))
}
