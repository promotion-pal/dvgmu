package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) ListTaskClarifications(ctx context.Context, req *connect.Request[api.ListTaskClarificationsRequest]) (*connect.Response[api.ListTaskClarificationsResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	rows, next, err := c.service.ListClarifications(ctx, actor.ID, req.Msg.Uuid, req.Msg.AfterId)
	if err != nil {
		return nil, c.taskReadError(err, "loading clarifications failed")
	}
	response := &api.ListTaskClarificationsResponse{NextAfterId: next}
	for _, row := range rows {
		item := &api.TaskClarification{
			Id: row.ID, Question: row.Question, RequestedBy: row.RequestedBy,
			RequestedAt: timestamppb.New(row.RequestedAt), Answer: row.Answer,
		}
		if row.AnsweredAt != nil && row.AnsweredBy != nil {
			item.AnsweredBy = *row.AnsweredBy
			item.AnsweredAt = timestamppb.New(*row.AnsweredAt)
		}
		response.Clarifications = append(response.Clarifications, item)
	}
	return connect.NewResponse(response), nil
}

func (c *TaskController) RequestTaskClarification(ctx context.Context, req *connect.Request[api.RequestTaskClarificationRequest]) (*connect.Response[api.RequestTaskClarificationResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	task, err := c.service.ChangeClarification(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, 0, req.Msg.Question)
	if err != nil {
		return nil, c.taskReadError(err, "requesting clarification failed")
	}
	return connect.NewResponse(&api.RequestTaskClarificationResponse{StatusId: *task.StatusID, Version: task.Version}), nil
}

func (c *TaskController) AnswerTaskClarification(ctx context.Context, req *connect.Request[api.AnswerTaskClarificationRequest]) (*connect.Response[api.AnswerTaskClarificationResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.ClarificationId <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("clarification_id must be positive"))
	}
	task, err := c.service.ChangeClarification(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, req.Msg.ClarificationId, req.Msg.Answer)
	if err != nil {
		return nil, c.taskReadError(err, "answering clarification failed")
	}
	return connect.NewResponse(&api.AnswerTaskClarificationResponse{StatusId: *task.StatusID, Version: task.Version}), nil
}

func (c *ServiceSettingsController) GetClarificationTransition(ctx context.Context, req *connect.Request[api.GetClarificationTransitionRequest]) (*connect.Response[api.GetClarificationTransitionResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	rule, err := c.service.GetClarificationTransition(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.GetClarificationTransitionResponse{}
	if rule.FromStatusID != 0 {
		response.Transition = &api.ClarificationTransition{FromStatusId: rule.FromStatusID, WaitingStatusId: rule.WaitingStatusID}
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) UpdateClarificationTransition(ctx context.Context, req *connect.Request[api.UpdateClarificationTransitionRequest]) (*connect.Response[api.UpdateClarificationTransitionResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	var rule *models.ServiceClarificationTransition
	if config := req.Msg.Transition; config != nil {
		rule = &models.ServiceClarificationTransition{FromStatusID: config.FromStatusId, WaitingStatusID: config.WaitingStatusId}
	}
	if err := c.service.UpdateClarificationTransition(ctx, req.Msg.ServiceId, rule); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateClarificationTransitionResponse{Transition: req.Msg.Transition}), nil
}
