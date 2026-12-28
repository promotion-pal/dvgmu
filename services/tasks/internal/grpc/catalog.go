package grpc

import (
	"context"
	"errors"
	"log/slog"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

type CatalogController struct {
	service *service.CatalogService
	log     *slog.Logger
}

func NewCatalogController(service *service.CatalogService, log *slog.Logger) *CatalogController {
	return &CatalogController{service: service, log: log}
}

func (c *CatalogController) CreateService(ctx context.Context, req *connect.Request[api.CreateServiceRequest]) (*connect.Response[api.CreateServiceResponse], error) {
	entry, err := c.service.Create(ctx, req.Msg.DirectionId, req.Msg.Code, req.Msg.Name, req.Msg.Description, req.Msg.SortOrder)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.CreateServiceResponse{Service: entryMessage(entry)}), nil
}

func (c *CatalogController) GetService(ctx context.Context, req *connect.Request[api.GetServiceRequest]) (*connect.Response[api.GetServiceResponse], error) {
	entry, err := c.service.Get(ctx, req.Msg.Id)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.GetServiceResponse{Service: entryMessage(entry)}), nil
}

func (c *CatalogController) ListServices(ctx context.Context, req *connect.Request[api.ListServicesRequest]) (*connect.Response[api.ListServicesResponse], error) {
	entries, next, err := c.service.List(ctx, req.Msg.DirectionId, req.Msg.AfterId, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.ListServicesResponse{NextAfterId: next}
	for _, entry := range entries {
		response.Services = append(response.Services, entryMessage(entry))
	}
	return connect.NewResponse(response), nil
}

func (c *CatalogController) ListRequestServices(ctx context.Context, req *connect.Request[api.ListRequestServicesRequest]) (*connect.Response[api.ListRequestServicesResponse], error) {
	entries, room, next, err := c.service.ListRequestServices(ctx, req.Msg.RoomId, req.Msg.AfterId, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.ListRequestServicesResponse{NextAfterId: next, Room: room}
	actor := access.CurrentApplicant(ctx)
	for _, entry := range entries {
		msg := entryMessage(entry)
		msg.CompletionMinutes = entry.SLACompletionMinutes
		msg.PdfAvailable = entry.PDFAvailable
		msg.RegistrationOnly = !actor.CanApply(entry.ApplicantRole)
		response.Services = append(response.Services, msg)
	}
	return connect.NewResponse(response), nil
}

func (c *CatalogController) UpdateService(ctx context.Context, req *connect.Request[api.UpdateServiceRequest]) (*connect.Response[api.UpdateServiceResponse], error) {
	entry, err := c.service.Update(ctx, req.Msg.Id, service.ServiceUpdate{
		DirectionID: req.Msg.DirectionId, Description: req.Msg.Description, Code: req.Msg.Code, Name: req.Msg.Name, SortOrder: req.Msg.SortOrder, Active: req.Msg.Active,
	})
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateServiceResponse{Service: entryMessage(entry)}), nil
}

func (c *CatalogController) DeleteService(ctx context.Context, req *connect.Request[api.DeleteServiceRequest]) (*connect.Response[api.DeleteServiceResponse], error) {
	entry, err := c.service.Delete(ctx, req.Msg.Id)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.DeleteServiceResponse{Service: entryMessage(entry)}), nil
}

func (c *CatalogController) GetServiceConfiguration(ctx context.Context, req *connect.Request[api.GetServiceConfigurationRequest]) (*connect.Response[api.GetServiceConfigurationResponse], error) {
	config, form, err := c.service.GetConfiguration(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	p := config.Processing
	response := &api.GetServiceConfigurationResponse{
		ExecutorCount:      config.ExecutorCount,
		PdfTemplate:        config.PDFTemplate,
		ReviewEnabled:      config.ReviewEnabled,
		CertificateJournal: config.Entry.CertificateJournal,
		RoomPolicy:         serviceRoomsResponse(config.Entry.RoomMode, config.Rooms),
		Processing:         &api.ServiceProcessing{CompletionMinutes: p.CompletionMinutes, WarningHours: p.WarningHours, NotifyOverdue: p.NotifyOverdue},
		ReadinessWarnings:  config.Warnings, StageNames: config.StageNames, Service: entryMessage(config.Entry),
		Form:    form,
		Routes:  routeMessages(config.Routes.Rules),
		Version: config.Version(),
	}
	if cert := config.PublishedCertificate; cert != nil {
		response.PublishedCertificate = &api.InitialPdfTemplate{Id: cert.ID, Revision: cert.Revision, PublishedVersionId: cert.PublishedVersionID}
	}
	if p.StartTo != 0 {
		response.Processing.Start = &api.StartTaskTransition{FromStatusId: p.StartFrom, ToStatusId: p.StartTo}
	}
	if p.CompleteTo != 0 {
		response.Processing.Complete = &api.CompleteTaskTransition{FromStatusId: p.CompleteFrom, ToStatusId: p.CompleteTo}
	}
	if config.Settings.InitialStatusID != 0 {
		response.Settings = &api.ServiceSettings{
			InitialStatusId:   config.Settings.InitialStatusID,
			DefaultPriorityId: config.Settings.DefaultPriorityID,
		}
	}
	return connect.NewResponse(response), nil
}

func (c *CatalogController) SaveServiceConfiguration(ctx context.Context, req *connect.Request[api.SaveServiceConfigurationRequest]) (*connect.Response[api.SaveServiceConfigurationResponse], error) {
	input := req.Msg.Service
	if input == nil {
		return nil, c.rpcError(service.ErrInvalidService)
	}
	entry := models.Service{
		ApplicantRole:       input.GetApplicantRole(),
		CertificateJournal:  input.CertificateJournal,
		Paper:               input.Paper,
		Electronic:          input.Electronic,
		Confidential:        input.GetConfidential(),
		RequiredRoute:       input.GetRequiredRoute(),
		DescriptionRequired: input.GetDescriptionRequired(),
		ID:                  input.Id,
		DirectionID:         input.DirectionId,
		Code:                input.Code,
		Name:                input.Name,
		Description:         input.Description,
		SortOrder:           input.SortOrder,
		Active:              input.Active == nil || input.GetActive(),
	}
	// Older editors omit newer fields. The version check on save protects
	// against concurrent changes between this read and the write.
	if entry.ID != 0 && (input.Confidential == nil || input.RequiredRoute == nil || input.DescriptionRequired == nil) {
		current, _, err := c.service.GetConfiguration(ctx, entry.ID)
		if err != nil {
			return nil, c.rpcError(err)
		}
		if input.Confidential == nil {
			entry.Confidential = current.Entry.Confidential
		}
		if input.DescriptionRequired == nil {
			entry.DescriptionRequired = current.Entry.DescriptionRequired
		}
		if input.RequiredRoute == nil {
			entry.RequiredRoute = current.Entry.RequiredRoute
		}
	}
	var settings *models.ServiceSettings
	if input := req.Msg.Settings; input != nil {
		settings = &models.ServiceSettings{
			InitialStatusID:   input.InitialStatusId,
			DefaultPriorityID: input.DefaultPriorityId,
		}
	}
	var processing *storage.Processing
	if p := req.Msg.Processing; p != nil {
		if p.Start != nil && (p.Start.FromStatusId <= 0 || p.Start.ToStatusId <= 0) || p.Complete != nil && (p.Complete.FromStatusId <= 0 || p.Complete.ToStatusId <= 0) {
			return nil, c.rpcError(service.ErrInvalidServiceSettings)
		}
		processing = &storage.Processing{
			StartFrom: p.Start.GetFromStatusId(), StartTo: p.Start.GetToStatusId(),
			CompleteFrom: p.Complete.GetFromStatusId(), CompleteTo: p.Complete.GetToStatusId(),
			CompletionMinutes: p.CompletionMinutes, WarningHours: p.WarningHours, NotifyOverdue: p.NotifyOverdue,
		}
	}
	var template *storage.InitialPDFTemplate
	if t := req.Msg.InitialPdfTemplate; t != nil {
		template = &storage.InitialPDFTemplate{ID: t.Id, Revision: t.Revision, PublishedVersionID: t.PublishedVersionId}
	}
	id, err := c.service.SaveWithProcessing(ctx, entry, req.Msg.ExpectedVersion, req.Msg.Form, settings, routeModels(req.Msg.Routes), processing, workflowStageModels(req.Msg.InitialStages), template)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.SaveServiceConfigurationResponse{ServiceId: id}), nil
}

func entryMessage(entry models.Service) *entity.Service {
	return &entity.Service{
		CertificateJournal: entry.CertificateJournal, Paper: entry.Paper, Electronic: entry.Electronic, PublishedVersionId: entry.PublishedVersionID,
		Id: entry.ID, DirectionId: entry.DirectionID, Description: entry.Description, Code: entry.Code, Name: entry.Name,
		SortOrder: entry.SortOrder, Active: &entry.Active, ApplicantRole: &entry.ApplicantRole, Confidential: &entry.Confidential, RequiredRoute: &entry.RequiredRoute, DescriptionRequired: &entry.DescriptionRequired,
	}
}

func (c *CatalogController) rpcError(err error) error {
	switch {
	case connect.CodeOf(err) == connect.CodeInvalidArgument:
		return err
	case errors.Is(err, storage.ErrTemplateServiceTaken), errors.Is(err, storage.ErrJournalUnavailable), errors.Is(err, storage.ErrJournalBinding), errors.Is(err, storage.ErrJournalSettings):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, storage.ErrTemplateConflict):
		return connect.NewError(connect.CodeAborted, err)
	case errors.Is(err, service.ErrCatalogRoomUnavailable):
		return connect.NewError(connect.CodeNotFound, service.ErrCatalogRoomUnavailable)
	case errors.Is(err, service.ErrFacilitiesUnavailable):
		c.log.Warn("facilities catalog request failed", "error", err)
		return connect.NewError(connect.CodeUnavailable, service.ErrFacilitiesUnavailable)
	case errors.Is(err, storage.ErrServiceWorkflowFormReference):
		return connect.NewError(connect.CodeInvalidArgument, errors.New("Поле или вариант используется в маршруте. Сначала измените переходы в настройках этапов."))
	case errors.Is(err, service.ErrInvalidServiceWorkflow), errors.Is(err, storage.ErrServiceWorkflowReference), errors.Is(err, storage.ErrServiceWorkflowFormReference):
		return connect.NewError(connect.CodeInvalidArgument, errors.New("Проверьте этапы, очереди, статусы и переходы до завершения заявки."))
	case errors.Is(err, storage.ErrActivationRoute):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, service.ErrInvalidService), errors.Is(err, service.ErrInvalidServiceForm),
		errors.Is(err, service.ErrInvalidServiceRoutes), errors.Is(err, service.ErrInvalidServiceSettings):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, storage.ErrStartStatusesUnavailable), errors.Is(err, storage.ErrCompleteStatusesUnavailable):
		return connect.NewError(connect.CodeInvalidArgument, errors.New("Проверьте статусы начала и завершения работы."))
	case errors.Is(err, storage.ErrServiceConfigurationVersionConflict):
		return connect.NewError(connect.CodeAborted, err)
	case errors.Is(err, storage.ErrInitialStatusUnavailable), errors.Is(err, storage.ErrDefaultPriorityUnavailable),
		errors.Is(err, storage.ErrServiceRouteQueueUnavailable), errors.Is(err, storage.ErrDisputeReturnPath):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		return connect.NewError(connect.CodeNotFound, errors.New("service not found"))
	case errors.Is(err, gorm.ErrDuplicatedKey):
		return connect.NewError(connect.CodeAlreadyExists, errors.New("service code already exists in this direction"))
	case errors.Is(err, gorm.ErrForeignKeyViolated):
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("direction does not exist or service is referenced by other records"))
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	default:
		c.log.Error("catalog operation failed", "error", err)
		return connect.NewError(connect.CodeInternal, errors.New("catalog operation failed"))
	}
}
