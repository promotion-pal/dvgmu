package grpc

import (
	"context"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) GetTaskSlaSummary(ctx context.Context, req *connect.Request[api.GetTaskSlaSummaryRequest]) (*connect.Response[api.GetTaskSlaSummaryResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	from, err := taskListTimestamp(req.Msg.CreatedFrom, "created_from")
	if err != nil {
		return nil, err
	}
	before, err := taskListTimestamp(req.Msg.CreatedBefore, "created_before")
	if err != nil {
		return nil, err
	}
	summary, err := c.service.GetSLASummary(ctx, actor.ID, models.TaskSLASummaryFilter{
		ServiceID: req.Msg.ServiceId, CreatedFrom: from, CreatedBefore: before,
	})
	if err != nil {
		return nil, c.rpcError(err, "loading SLA summary failed")
	}
	response := &api.GetTaskSlaSummaryResponse{
		TotalTasks: summary.TotalTasks, OpenInTime: summary.OpenInTime, OpenOverdue: summary.OpenOverdue,
		CompletedInTime: summary.CompletedInTime, CompletedLate: summary.CompletedLate, WithoutDeadline: summary.WithoutDeadline,
		CompletedWithoutDeadline: summary.CompletedWithoutDeadline, WithFirstResponse: summary.WithFirstResponse,
		WithoutFirstResponse: summary.WithoutFirstResponse, AverageFirstResponseSeconds: summary.AverageFirstResponseSeconds,
	}
	if completed := summary.CompletedInTime + summary.CompletedLate; completed > 0 {
		ratio := float64(summary.CompletedInTime) / float64(completed)
		response.CompletionOnTimeRatio = &ratio
	}
	return connect.NewResponse(response), nil
}
