package grpc

import (
	"context"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) GetTaskWorkflowActions(ctx context.Context, req *connect.Request[api.GetTaskWorkflowActionsRequest]) (*connect.Response[api.GetTaskWorkflowActionsResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	actions, err := c.service.GetWorkflowActions(ctx, actor.ID, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, "loading workflow actions failed")
	}
	response := &api.GetTaskWorkflowActionsResponse{Version: actions.Version, StageCode: actions.StageCode, StageName: actions.StageName}
	for _, action := range actions.Actions {
		var result string
		issue := action.CloseStatusID > 0 && action.IssueResultPDF != nil && *action.IssueResultPDF
		if issue {
			result = action.ResultText
			if result == "" {
				result = action.Name
			}
		}
		response.Actions = append(response.Actions, &api.TaskWorkflowActionOption{
			IssueResultPdf: issue, DefaultResult: result, Code: action.Code, Name: action.Name, RequiresComment: action.RequiresComment,
		})
	}
	return connect.NewResponse(response), nil
}

func (c *TaskController) ExecuteTaskWorkflowAction(ctx context.Context, req *connect.Request[api.ExecuteTaskWorkflowActionRequest]) (*connect.Response[api.ExecuteTaskWorkflowActionResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	result, err := c.service.ExecuteWorkflowAction(ctx, actor.ID, req.Msg.Uuid, req.Msg.ActionCode, req.Msg.Comment, req.Msg.ExpectedVersion)
	if err != nil {
		return nil, c.taskReadError(err, "executing workflow action failed")
	}
	response := &api.ExecuteTaskWorkflowActionResponse{Version: result.Version, StageCode: result.StageCode, StageName: result.StageName, StatusId: result.StatusID}
	if result.CompletedAt != nil {
		response.CompletedAt = timestamppb.New(*result.CompletedAt)
	}
	return connect.NewResponse(response), nil
}
