package grpc

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

type TaskController struct {
	service   *service.TaskService
	applicant *access.ApplicantResolver
	log       *slog.Logger
}

func NewTaskController(service *service.TaskService, applicant *access.ApplicantResolver, log *slog.Logger) *TaskController {
	return &TaskController{service: service, applicant: applicant, log: log}
}

func (c *TaskController) GetRoomCalendar(ctx context.Context, req *connect.Request[api.GetRoomCalendarRequest]) (*connect.Response[api.GetRoomCalendarResponse], error) {
	if _, err := c.applicant.Resolve(ctx, req.Header()); err != nil {
		return nil, err
	}
	out, err := c.service.RoomCalendar(ctx, req.Msg.RoomId, req.Msg.Date)
	if err != nil {
		return nil, c.rpcError(err, "room calendar unavailable")
	}
	return connect.NewResponse(out), nil
}

func (c *TaskController) CreateTask(ctx context.Context, req *connect.Request[api.CreateTaskRequest]) (*connect.Response[api.CreateTaskResponse], error) {
	applicant, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	input := taskRegistrationInput(req.Msg)
	task, err := c.service.Create(access.WithApplicant(ctx, applicant), input, applicant.ID, applicant.DepartmentID)
	if err != nil {
		return nil, c.rpcError(err, "task registration failed")
	}
	return connect.NewResponse(&api.CreateTaskResponse{Task: registeredTaskMessage(task, input), StatusName: task.RegistrationStatusName}), nil
}

func taskRegistrationInput(req *api.CreateTaskRequest) service.TaskRegistration {
	return service.TaskRegistration{
		ServiceID: req.ServiceId, FormVersion: req.FormVersion,
		ExpectedConfidential: req.ExpectedConfidential, ExpectedQueueCode: req.ExpectedQueueCode,
		Title: req.Title, Description: req.Description, ExtraFields: req.ExtraFields,
		IdempotencyKey: req.IdempotencyKey, RoomID: req.RoomId,
	}
}

func registeredTaskMessage(task models.Task, input service.TaskRegistration) *entity.Task {
	return &entity.Task{
		Uuid: task.UUID, Number: task.Number, Title: task.Title, Description: task.Description,
		CreatedAt: timestamppb.New(task.CreatedAt), UpdatedAt: timestamppb.New(task.UpdatedAt), Version: task.Version,
		ServiceId: *task.ServiceID, DirectionId: *task.DirectionID, StatusId: *task.StatusID, PriorityId: *task.PriorityID,
		FormVersion: input.FormVersion, ExtraFields: input.ExtraFields,
		RoomId: task.RoomID, RoomName: task.RoomName, RoomLocation: task.RoomLocation,
		Sla: taskSLA(task.CertificateReadyAt, task.SLADueAt, task.ResultSubmittedAt, task.CompletedAt, task.FirstResponseAt, task.CreatedAt, time.Now()),
	}
}

func (c *TaskController) GetMyTask(ctx context.Context, req *connect.Request[api.GetMyTaskRequest]) (*connect.Response[api.GetMyTaskResponse], error) {
	const failureMessage = "loading task failed"
	applicant, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	details, err := c.service.GetMine(ctx, applicant.ID, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, failureMessage)
	}
	task, formSchema, err := taskDetailsMessage(details)
	if err != nil {
		return nil, c.rpcError(err, failureMessage)
	}
	return connect.NewResponse(&api.GetMyTaskResponse{
		HasResultPdf: details.HasResultPDF, ResultPdfBytes: details.ResultPDFBytes,
		Task: task, FormSchema: formSchema, ResultRating: details.ResultRating, CanRateResult: details.CanRateResult,
		ServiceName: details.ServiceName, StatusName: details.StatusName, StatusColor: details.StatusColor, PriorityName: details.PriorityName,
	}), nil
}

func (c *TaskController) GetMyTaskPDF(ctx context.Context, req *connect.Request[api.GetMyTaskPDFRequest]) (*connect.Response[api.GetMyTaskPDFResponse], error) {
	applicant, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	content, err := c.service.MyResultPDF(ctx, applicant.ID, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, "loading task PDF failed")
	}
	resp := connect.NewResponse(&api.GetMyTaskPDFResponse{Content: content})
	resp.Header().Set("Cache-Control", "private, no-store")
	return resp, nil
}

func (c *TaskController) GetAssignedTask(ctx context.Context, req *connect.Request[api.GetAssignedTaskRequest]) (*connect.Response[api.GetAssignedTaskResponse], error) {
	const failureMessage = "loading assigned task failed"
	assignee, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	details, err := c.service.GetAssigned(ctx, assignee.ID, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, failureMessage)
	}
	task, formSchema, err := taskDetailsMessage(details)
	if err != nil {
		return nil, c.rpcError(err, failureMessage)
	}
	return connect.NewResponse(&api.GetAssignedTaskResponse{
		Task: task, FormSchema: formSchema,
		ServiceName: details.ServiceName, StatusName: details.StatusName, StatusColor: details.StatusColor, PriorityName: details.PriorityName,
		CanStart: details.CanStart, CanComplete: details.CanComplete, CanRequestClarification: details.CanRequestClarification,
		ResultReturnReason: details.ResultReturnReason, CertificateOrder: details.CertificateOrder,
	}), nil
}

func (c *TaskController) GetQueueTask(ctx context.Context, req *connect.Request[api.GetQueueTaskRequest]) (*connect.Response[api.GetQueueTaskResponse], error) {
	const failureMessage = "loading queue task failed"
	viewer, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	details, err := c.service.GetInQueue(ctx, viewer.ID, req.Msg.QueueCode, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, failureMessage)
	}
	task, formSchema, err := taskDetailsMessage(details)
	if err != nil {
		return nil, c.rpcError(err, failureMessage)
	}
	task.AssignmentOnly = details.Confidential
	task.HasAssignee = details.HasAssignee || details.AssigneeUUID != nil
	if details.Confidential {
		task.Sla = nil
	}
	return connect.NewResponse(&api.GetQueueTaskResponse{
		Task: task, FormSchema: formSchema, AssigneeUuid: details.AssigneeUUID, RoutingOutcome: string(details.RoutingOutcome),
		ServiceName: details.ServiceName, StatusName: details.StatusName, StatusColor: details.StatusColor, PriorityName: details.PriorityName,
		CanUpdatePriority: details.CanUpdatePriority, CanUpdateDeadline: details.CanUpdateDeadline,
	}), nil
}

func taskDetailsMessage(details models.TaskDetails) (*entity.Task, *entity.ServiceFormSchema, error) {
	extraFields := &structpb.Struct{}
	if err := protojson.Unmarshal([]byte(details.ExtraFields), extraFields); err != nil {
		return nil, nil, fmt.Errorf("decode stored task fields: %w", err)
	}
	var formSchema *entity.ServiceFormSchema
	if details.FormSchema != nil {
		formSchema = &entity.ServiceFormSchema{}
		if err := protojson.Unmarshal([]byte(*details.FormSchema), formSchema); err != nil {
			return nil, nil, fmt.Errorf("decode stored task form: %w", err)
		}
	}

	var completedAt, disputeDueAt *timestamppb.Timestamp
	if details.CompletedAt != nil {
		completedAt = timestamppb.New(*details.CompletedAt)
	}
	if details.DisputeDueAt != nil {
		disputeDueAt = timestamppb.New(*details.DisputeDueAt)
	}
	return &entity.Task{
		Uuid: details.UUID, Number: details.Number, Title: details.Title, Description: details.Description,
		CreatedAt: timestamppb.New(details.CreatedAt), UpdatedAt: timestamppb.New(details.UpdatedAt), Version: details.Version,
		ServiceId: details.ServiceID, DirectionId: details.DirectionID, StatusId: details.StatusID, PriorityId: details.PriorityID,
		RoomId: details.RoomID, RoomName: details.RoomName, RoomLocation: details.RoomLocation,
		FormVersion: details.FormVersion, ExtraFields: extraFields, Result: details.Result, CompletedAt: completedAt, DisputeDueAt: disputeDueAt,
		Sla: taskSLA(details.CertificateReadyAt, details.SLADueAt, details.ResultSubmittedAt, details.CompletedAt, details.FirstResponseAt, details.CreatedAt, time.Now()),
	}, formSchema, nil
}

func (c *TaskController) GetMyTaskHistory(ctx context.Context, req *connect.Request[api.GetMyTaskHistoryRequest]) (*connect.Response[api.GetMyTaskHistoryResponse], error) {
	applicant, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	events, err := c.service.GetHistoryMine(ctx, applicant.ID, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, "loading task history failed")
	}
	response := &api.GetMyTaskHistoryResponse{Events: make([]*api.MyTaskHistoryEvent, 0, len(events))}
	for _, event := range events {
		item := &api.MyTaskHistoryEvent{
			Kind: event.Kind, Reason: event.Reason, CreatedAt: timestamppb.New(event.CreatedAt),
		}
		if event.RegisteredBy != nil && event.IntakeChannel != nil && event.ReceivedAt != nil {
			item.Intake = &api.TaskIntake{RegisteredBy: *event.RegisteredBy, Channel: *event.IntakeChannel, ReceivedAt: timestamppb.New(*event.ReceivedAt)}
		}
		response.Events = append(response.Events, item)
	}
	return connect.NewResponse(response), nil
}

func (c *TaskController) taskReadError(err error, failureMessage string) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return connect.NewError(connect.CodeNotFound, errors.New("task not found"))
	}
	return c.rpcError(err, failureMessage)
}

func (c *TaskController) rpcError(err error, failureMessage string) error {
	switch {
	case errors.Is(err, service.ErrTaskPDF):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, storage.ErrBookingTaken), errors.Is(err, storage.ErrBookingConfig), errors.Is(err, storage.ErrBookingInvalid), errors.Is(err, storage.ErrBookingSchedule):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, service.ErrInvalidTask), errors.Is(err, storage.ErrTaskWorkflowComment):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, service.ErrTaskApplicantRequired):
		return connect.NewError(connect.CodeUnauthenticated, err)
	case errors.Is(err, storage.ErrApplicantRole), errors.Is(err, storage.ErrTaskScheduleAccessDenied), errors.Is(err, storage.ErrQueueViewAccessDenied), errors.Is(err, storage.ErrTaskIntakeAccessDenied), errors.Is(err, storage.ErrTaskWorkflowAccess):
		return connect.NewError(connect.CodePermissionDenied, err)
	case errors.Is(err, storage.ErrTaskWorkflowUnavailable), errors.Is(err, storage.ErrTaskWorkflowFieldValue), errors.Is(err, storage.ErrServiceWorkflowReference), errors.Is(err, storage.ErrTaskReportRequired):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		return connect.NewError(connect.CodeNotFound, errors.New("service not found"))
	case errors.Is(err, service.ErrFacilitiesUnavailable):
		c.log.Warn("task room lookup failed", "error", err)
		return connect.NewError(connect.CodeUnavailable, service.ErrFacilitiesUnavailable)
	case errors.Is(err, service.ErrCatalogRoomUnavailable), errors.Is(err, storage.ErrTaskRoomRequired), errors.Is(err, storage.ErrTaskRoomNotAllowed):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, storage.ErrRecipientChanged), errors.Is(err, storage.ErrDescriptionRequired), errors.Is(err, storage.ErrRequiredRouteUnavailable), errors.Is(err, storage.ErrConfidentialityChanged), errors.Is(err, storage.ErrTaskServiceUnavailable), errors.Is(err, storage.ErrTaskDefaultsMissing),
		errors.Is(err, storage.ErrInitialStatusUnavailable), errors.Is(err, storage.ErrDefaultPriorityUnavailable):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, storage.ErrTaskWorkNoteUnavailable), errors.Is(err, storage.ErrTaskScheduleUnavailable), errors.Is(err, storage.ErrTaskPriorityUnavailable), errors.Is(err, storage.ErrResultRatingUnavailable), errors.Is(err, storage.ErrResultDisputeUnavailable), errors.Is(err, storage.ErrResultReviewUnavailable), errors.Is(err, storage.ErrClarificationUnavailable), errors.Is(err, storage.ErrTaskStartUnavailable), errors.Is(err, storage.ErrStartStatusesUnavailable),
		errors.Is(err, storage.ErrTaskCompleteUnavailable), errors.Is(err, storage.ErrCompleteStatusesUnavailable), errors.Is(err, storage.ErrTaskHandoffUnavailable), errors.Is(err, storage.ErrDisputeReturnPath):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, storage.ErrTaskFormChanged), errors.Is(err, storage.ErrTaskVersionConflict):
		return connect.NewError(connect.CodeAborted, err)
	case errors.Is(err, storage.ErrTaskRegistrationKeyConflict):
		return connect.NewError(connect.CodeAlreadyExists, err)
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	default:
		c.log.Error(failureMessage, "error", err)
		return connect.NewError(connect.CodeInternal, errors.New(failureMessage))
	}
}
