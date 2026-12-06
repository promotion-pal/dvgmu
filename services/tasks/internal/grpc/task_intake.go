package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
)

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
	task, err := c.service.Create(ctx, input, applicant.ID, applicant.DepartmentID)
	if err != nil {
		return nil, c.rpcError(err, failureMessage)
	}
	return connect.NewResponse(&api.RegisterTaskForApplicantResponse{Task: registeredTaskMessage(task, input)}), nil
}
