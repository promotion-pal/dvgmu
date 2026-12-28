package grpc

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func taskSLA(readyAt, dueAt, submittedAt, completedAt, firstResponseAt *time.Time, createdAt, now time.Time) *entity.TaskSla {
	sla := &entity.TaskSla{State: entity.TaskSlaState_TASK_SLA_STATE_NO_DEADLINE}
	if firstResponseAt != nil {
		sla.FirstResponseAt = timestamppb.New(*firstResponseAt)
		seconds := int64(max(firstResponseAt.Sub(createdAt), 0) / time.Second)
		sla.FirstResponseSeconds = &seconds
	}
	if dueAt == nil {
		return sla
	}
	sla.DueAt = timestamppb.New(*dueAt)
	if completedAt != nil {
		finishedAt := completedAt
		if submittedAt != nil {
			finishedAt = submittedAt
		}
		sla.State = entity.TaskSlaState_TASK_SLA_STATE_COMPLETED_IN_TIME
		if finishedAt.After(*dueAt) {
			sla.State = entity.TaskSlaState_TASK_SLA_STATE_COMPLETED_LATE
		}
	} else if readyAt != nil {
		sla.State = entity.TaskSlaState_TASK_SLA_STATE_IN_TIME
		if readyAt.After(*dueAt) {
			sla.State = entity.TaskSlaState_TASK_SLA_STATE_OVERDUE
		}
	} else if !now.Before(*dueAt) {
		sla.State = entity.TaskSlaState_TASK_SLA_STATE_OVERDUE
	} else {
		sla.State = entity.TaskSlaState_TASK_SLA_STATE_IN_TIME
	}
	return sla
}

func (c *ServiceSettingsController) GetServiceSla(ctx context.Context, req *connect.Request[api.GetServiceSlaRequest]) (*connect.Response[api.GetServiceSlaResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	minutes, hours, overdue, err := c.service.GetSLA(ctx, req.Msg.ServiceId)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.GetServiceSlaResponse{CompletionMinutes: minutes, WarningHours: &hours, NotifyOverdue: overdue}), nil
}

func (c *ServiceSettingsController) UpdateServiceSla(ctx context.Context, req *connect.Request[api.UpdateServiceSlaRequest]) (*connect.Response[api.UpdateServiceSlaResponse], error) {
	if c.requireAdmin == nil {
		return nil, connect.NewError(connect.CodeUnimplemented, errors.New("session authentication is not configured"))
	}
	if err := c.requireAdmin(ctx, req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.UpdateSLA(ctx, req.Msg.ServiceId, req.Msg.CompletionMinutes, req.Msg.WarningHours, req.Msg.NotifyOverdue); err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.UpdateServiceSlaResponse{CompletionMinutes: req.Msg.CompletionMinutes, WarningHours: req.Msg.WarningHours, NotifyOverdue: req.Msg.NotifyOverdue}), nil
}
