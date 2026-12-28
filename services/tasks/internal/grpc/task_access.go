package grpc

import (
	"context"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) GetMyTaskAccess(ctx context.Context, req *connect.Request[api.GetMyTaskAccessRequest]) (*connect.Response[api.GetMyTaskAccessResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	rights, err := c.taskAccess(ctx, actor)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(rights), nil
}

func (c *TaskController) taskAccess(ctx context.Context, actor access.Applicant) (*api.GetMyTaskAccessResponse, error) {
	rights, err := c.service.Access(ctx, actor.ID)
	if err != nil {
		return nil, c.rpcError(err, "loading task access failed")
	}
	// Reports always filter individual rows by queue grants, including for admins.
	return &api.GetMyTaskAccessResponse{
		CanExecute:       rights.CanExecute,
		CanViewQueues:    rights.CanViewQueues,
		CanViewAnalytics: actor.IsAdmin || rights.CanViewQueues,
	}, nil
}
