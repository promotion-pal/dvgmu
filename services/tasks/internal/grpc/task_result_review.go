package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) GetTaskResultReview(ctx context.Context, req *connect.Request[api.GetTaskResultReviewRequest]) (*connect.Response[api.GetTaskResultReviewResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	review, err := c.service.GetResultReview(ctx, actor.ID, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, "loading result review failed")
	}
	return connect.NewResponse(&api.GetTaskResultReviewResponse{
		Result: review.Result, DueAt: timestamppb.New(review.DueAt), CanDecide: review.CanDecide, Version: review.Version,
	}), nil
}

func (c *TaskController) DecideTaskResult(ctx context.Context, req *connect.Request[api.DecideTaskResultRequest]) (*connect.Response[api.DecideTaskResultResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	accept := req.Msg.Decision == api.TaskResultDecision_TASK_RESULT_DECISION_ACCEPT
	if !accept && req.Msg.Decision != api.TaskResultDecision_TASK_RESULT_DECISION_RETURN {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("decision must be accept or return"))
	}
	task, err := c.service.DecideResult(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, accept, req.Msg.Reason)
	if err != nil {
		return nil, c.taskReadError(err, "deciding task result failed")
	}
	response := &api.DecideTaskResultResponse{StatusId: *task.StatusID, Version: task.Version}
	if task.CompletedAt != nil {
		response.CompletedAt = timestamppb.New(*task.CompletedAt)
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) GetResultReviewSettings(ctx context.Context, req *connect.Request[api.GetResultReviewSettingsRequest]) (*connect.Response[api.GetResultReviewSettingsResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	config, err := c.service.GetResultReviewSettings(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	response := &api.GetResultReviewSettingsResponse{}
	if config.WaitingStatusID != 0 {
		response.Settings = resultReviewSettingsMessage(config)
	}
	return connect.NewResponse(response), nil
}

func (c *ServiceSettingsController) UpdateResultReviewSettings(ctx context.Context, req *connect.Request[api.UpdateResultReviewSettingsRequest]) (*connect.Response[api.UpdateResultReviewSettingsResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	var config *models.ServiceResultReviewSettings
	if settings := req.Msg.Settings; settings != nil {
		config = &models.ServiceResultReviewSettings{
			WaitingStatusID: settings.WaitingStatusId, ReviewTimeoutMinutes: settings.ReviewTimeoutMinutes,
		}
		if settings.ReviewerUuid != "" {
			config.ReviewerUUID = &settings.ReviewerUuid
		}
	}
	if err := c.service.UpdateResultReviewSettings(ctx, req.Msg.ServiceId, config, c.requireActiveUser); err != nil {
		var rpcErr *connect.Error
		if errors.As(err, &rpcErr) {
			return nil, rpcErr
		}
		return nil, c.rpcError(err)
	}
	response := &api.UpdateResultReviewSettingsResponse{}
	if config != nil {
		response.Settings = resultReviewSettingsMessage(*config)
	}
	return connect.NewResponse(response), nil
}

func resultReviewSettingsMessage(config models.ServiceResultReviewSettings) *api.ResultReviewSettings {
	message := &api.ResultReviewSettings{
		WaitingStatusId: config.WaitingStatusID, ReviewTimeoutMinutes: config.ReviewTimeoutMinutes,
	}
	if config.ReviewerUUID != nil {
		message.ReviewerUuid = *config.ReviewerUUID
	}
	return message
}

func (c *TaskController) ListTaskResultReviews(ctx context.Context, req *connect.Request[api.ListTaskResultReviewsRequest]) (*connect.Response[api.ListTaskResultReviewsResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	var after *models.TaskResultReviewCursor
	if cursor := req.Msg.After; cursor != nil {
		dueAt, err := taskListTimestamp(cursor.DueAt, "after.due_at")
		if err != nil {
			return nil, err
		}
		if dueAt == nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("after.due_at is required"))
		}
		after = &models.TaskResultReviewCursor{DueAt: *dueAt, TaskID: cursor.TaskId}
	}
	reviews, next, err := c.service.ListResultReviews(ctx, actor.ID, after, req.Msg.PageSize)
	if err != nil {
		return nil, c.rpcError(err, "listing result reviews failed")
	}
	response := &api.ListTaskResultReviewsResponse{Reviews: make([]*api.TaskResultReviewListItem, 0, len(reviews))}
	for _, review := range reviews {
		response.Reviews = append(response.Reviews, &api.TaskResultReviewListItem{
			Uuid: review.UUID, Number: review.Number, Title: review.Title, DueAt: timestamppb.New(review.DueAt),
		})
	}
	if next != nil {
		response.NextCursor = &api.TaskResultReviewsCursor{DueAt: timestamppb.New(next.DueAt), TaskId: next.TaskID}
	}
	return connect.NewResponse(response), nil
}
