package grpc

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
)

func (c *ServiceRoutesController) GetServiceWorkflow(ctx context.Context, req *connect.Request[api.GetServiceWorkflowRequest]) (*connect.Response[api.GetServiceWorkflowResponse], error) {
	workflow, err := c.service.GetWorkflow(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.GetServiceWorkflowResponse{
		ServiceId: workflow.ServiceID, Version: workflow.Version, Stages: workflowStageMessages(workflow.Stages),
	}), nil
}

func (c *ServiceRoutesController) UpdateServiceWorkflow(ctx context.Context, req *connect.Request[api.UpdateServiceWorkflowRequest]) (*connect.Response[api.UpdateServiceWorkflowResponse], error) {
	workflow, err := c.service.UpdateWorkflow(ctx, req.Msg.ServiceId, req.Msg.ExpectedVersion, workflowStageModels(req.Msg.Stages))
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateServiceWorkflowResponse{
		ServiceId: workflow.ServiceID, Version: workflow.Version, Stages: workflowStageMessages(workflow.Stages),
	}), nil
}

func workflowStageModels(messages []*api.WorkflowStage) []models.WorkflowStage {
	stages := make([]models.WorkflowStage, 0, len(messages))
	for _, message := range messages {
		stage := models.WorkflowStage{
			RouteByDepartment: message.GetRouteByDepartment(),
			ReportRequired:    message.GetReportRequired(),
			ExecutorUUIDs:     message.GetExecutorUuids(), ExecutorGroupIDs: message.GetExecutorGroupIds(),
			Code: strings.TrimSpace(message.GetCode()), Name: strings.TrimSpace(message.GetName()),
			QueueCode: strings.TrimSpace(message.GetQueueCode()), StatusID: message.GetStatusId(),
			Actions: make([]models.WorkflowAction, 0, len(message.GetActions())),
		}
		if b := message.GetEntryByField(); b != nil {
			stage.EntryByField = &models.WorkflowFieldTransition{FieldCode: b.FieldCode, NextStageByValue: b.NextStageByValue}
		}
		for _, action := range message.GetActions() {
			clarification := action.GetRequestClarification()
			waitingStatusID := action.GetClarificationStatusId()
			model := models.WorkflowAction{
				Code: strings.TrimSpace(action.GetCode()), Name: strings.TrimSpace(action.GetName()),
				ResultText:     strings.TrimSpace(action.GetResultText()),
				ConfirmBooking: action.ConfirmBooking, IssueResultPDF: action.IssueResultPdf,
				RequiresComment:      action.GetRequiresComment() || clarification || waitingStatusID != 0 || action.GetReturnReport(),
				ReturnReport:         action.GetReturnReport(),
				RequestClarification: clarification, ClarificationStatusID: waitingStatusID,
				NextStageCode: strings.TrimSpace(action.GetNextStageCode()), CloseStatusID: action.GetCloseStatusId(),
			}
			if branch, ok := action.GetTransition().(*api.WorkflowAction_FieldTransition); ok {
				model.FieldTransition = &models.WorkflowFieldTransition{
					FieldCode: strings.TrimSpace(branch.FieldTransition.GetFieldCode()), NextStageByValue: branch.FieldTransition.GetNextStageByValue(),
				}
			}
			stage.Actions = append(stage.Actions, model)
		}
		stages = append(stages, stage)
	}
	return stages
}

func workflowStageMessages(stages []models.WorkflowStage) []*api.WorkflowStage {
	messages := make([]*api.WorkflowStage, 0, len(stages))
	for _, stage := range stages {
		message := &api.WorkflowStage{ExecutorUuids: stage.ExecutorUUIDs, ExecutorGroupIds: stage.ExecutorGroupIDs, Code: stage.Code, Name: stage.Name, QueueCode: stage.QueueCode, StatusId: stage.StatusID}
		message.ReportRequired = stage.ReportRequired
		message.RouteByDepartment = stage.RouteByDepartment
		if b := stage.EntryByField; b != nil {
			message.EntryByField = &api.WorkflowFieldTransition{FieldCode: b.FieldCode, NextStageByValue: b.NextStageByValue}
		}
		for _, action := range stage.Actions {
			entry := &api.WorkflowAction{
				ResultText: action.ResultText, ConfirmBooking: action.ConfirmBooking, IssueResultPdf: action.IssueResultPDF,
				Code: action.Code, Name: action.Name, RequiresComment: action.RequiresComment,
			}
			switch {
			case action.ReturnReport:
				entry.Transition = &api.WorkflowAction_ReturnReport{ReturnReport: true}
			case action.NextStageCode != "":
				entry.Transition = &api.WorkflowAction_NextStageCode{NextStageCode: action.NextStageCode}
			case action.CloseStatusID != 0:
				entry.Transition = &api.WorkflowAction_CloseStatusId{CloseStatusId: action.CloseStatusID}
			case action.RequestClarification:
				entry.Transition = &api.WorkflowAction_RequestClarification{RequestClarification: true}
			case action.ClarificationStatusID != 0:
				entry.Transition = &api.WorkflowAction_ClarificationStatusId{ClarificationStatusId: action.ClarificationStatusID}
			case action.FieldTransition != nil:
				entry.Transition = &api.WorkflowAction_FieldTransition{FieldTransition: &api.WorkflowFieldTransition{
					FieldCode: action.FieldTransition.FieldCode, NextStageByValue: action.FieldTransition.NextStageByValue,
				}}
			}
			message.Actions = append(message.Actions, entry)
		}
		messages = append(messages, message)
	}
	return messages
}
