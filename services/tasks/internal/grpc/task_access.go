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
	counts, err := c.service.WorkspaceCounts(ctx, actor.ID, req.Msg.IncludeCounts, rights.CanExecute, rights.CanDispatch)
	if err != nil {
		return nil, c.rpcError(err, "loading workspace counts failed")
	}
	rights.ReviewCount = uint32(counts.Reviews)
	if req.Msg.IncludeCounts {
		active, completed, assigned := uint32(counts.Active), uint32(counts.Completed), uint32(counts.Assigned)
		rights.ActiveCount = &active
		rights.CompletedCount = &completed
		if rights.CanDispatch {
			n := uint32(counts.Dispatch)
			rights.DispatchCount = &n
		}
		if rights.CanExecute {
			rights.AssignedCount = &assigned
		}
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
		CanViewRegistry: rights.CanViewQueues && rights.CanViewRegistry, CanExportRegistry: rights.CanViewQueues && rights.CanExportRegistry,
		CanDispatch:      rights.CanViewQueues && rights.CanDispatch,
		CanExecute:       rights.CanExecute,
		CanViewQueues:    rights.CanViewQueues,
		CanViewAnalytics: actor.IsAdmin || rights.CanViewQueues,
	}, nil
}
