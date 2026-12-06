package grpc

import (
	"context"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) RateTaskResult(ctx context.Context, req *connect.Request[api.RateTaskResultRequest]) (*connect.Response[api.RateTaskResultResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	version, err := c.service.RateResult(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, req.Msg.Rating)
	if err != nil {
		return nil, c.taskReadError(err, "rating task result failed")
	}
	return connect.NewResponse(&api.RateTaskResultResponse{Rating: req.Msg.Rating, Version: version}), nil
}
