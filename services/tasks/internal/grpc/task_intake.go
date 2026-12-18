package grpc

import (
	"context"
	"dvgmu/tasks/internal/access"
	"errors"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
)

func (c *TaskController) ListTaskApplicants(ctx context.Context, req *connect.Request[api.ListTaskApplicantsRequest]) (*connect.Response[api.ListTaskApplicantsResponse], error) {
	registrar, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.CheckIntakeGrant(ctx, registrar.ID, req.Msg.ServiceId); err != nil {
		return nil, c.rpcError(err, "checking task intake access failed")
	}
	query := strings.Join(strings.Fields(req.Msg.Query), " ")
	out := &api.ListTaskApplicantsResponse{}
	if query == "" {
		return connect.NewResponse(out), nil
	}
	if length := utf8.RuneCountInString(query); length < 2 || length > 100 || strings.ContainsRune(query, 0) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("provide a search query of 2–100 characters"))
	}
	page, err := c.applicant.SearchActiveEmployees(ctx, query)
	if err != nil {
		return nil, err
	}
	for _, employee := range page.Users {
		out.Applicants = append(out.Applicants, &api.TaskApplicant{Uuid: employee.Uuid, FullName: employee.FullName})
	}
	out.HasMore = page.NextOffset != 0
	return connect.NewResponse(out), nil
}

func (c *TaskController) RegisterTaskForApplicant(ctx context.Context, req *connect.Request[api.RegisterTaskForApplicantRequest]) (*connect.Response[api.RegisterTaskForApplicantResponse], error) {
	const failureMessage = "registering task on behalf of an applicant failed"
	registrar, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.Task == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("task is required"))
	}
	if err := c.service.CheckIntakeGrant(ctx, registrar.ID, req.Msg.Task.ServiceId); err != nil {
		return nil, c.rpcError(err, failureMessage)
	}
	applicantID, err := uuid.Parse(req.Msg.ApplicantUuid)
	if err != nil || applicantID == uuid.Nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("valid applicant_uuid is required"))
	}
	receivedAt, err := taskListTimestamp(req.Msg.ReceivedAt, "received_at")
	if err != nil {
		return nil, err
	}
	if receivedAt == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("received_at is required"))
	}
	applicant, err := c.applicant.ResolveApplicant(ctx, applicantID.String())
	if err != nil {
		return nil, err
	}
	input := taskRegistrationInput(req.Msg.Task)
	input.Intake = &models.TaskIntake{RegisteredBy: registrar.ID, Channel: req.Msg.Channel, ReceivedAt: *receivedAt}
	task, err := c.service.Create(access.WithApplicant(ctx, applicant), input, applicant.ID, applicant.DepartmentID)
	if err != nil {
		return nil, c.rpcError(err, failureMessage)
	}
	return connect.NewResponse(&api.RegisterTaskForApplicantResponse{Task: registeredTaskMessage(task, input), StatusName: task.RegistrationStatusName}), nil
}

func (c *TaskController) PreviewTaskRecipient(ctx context.Context, req *connect.Request[api.PreviewTaskRecipientRequest]) (*connect.Response[api.PreviewTaskRecipientResponse], error) {
	const failure = "preview task recipient failed"
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.ApplicantUuid != "" {
		if err := c.service.CheckIntakeGrant(ctx, actor.ID, req.Msg.ServiceId); err != nil {
			return nil, c.rpcError(err, failure)
		}
		id, err := uuid.Parse(req.Msg.ApplicantUuid)
		if err != nil || id == uuid.Nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid applicant"))
		}
		actor, err = c.applicant.ResolveApplicant(ctx, id.String())
		if err != nil {
			return nil, err
		}
	}
	queue, err := c.service.PreviewRecipient(access.WithApplicant(ctx, actor), req.Msg.ServiceId, actor.DepartmentID, req.Msg.Choices)
	if errors.Is(err, storage.ErrTaskWorkflowFieldValue) {
		return connect.NewResponse(&api.PreviewTaskRecipientResponse{WaitingForChoice: true}), nil
	}
	if err != nil {
		return nil, c.rpcError(err, failure)
	}
	return connect.NewResponse(&api.PreviewTaskRecipientResponse{QueueCode: queue.Code, QueueName: queue.Name}), nil
}
