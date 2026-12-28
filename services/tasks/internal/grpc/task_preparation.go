package grpc

import (
	"connectrpc.com/connect"
	"context"
	"dvgmu/tasks/internal/service"
	"errors"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) PrepareTaskDocument(ctx context.Context, req *connect.Request[api.PrepareTaskDocumentRequest]) (*connect.Response[api.PrepareTaskDocumentResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	out, err := c.service.PrepareDocument(ctx, actor.ID, req.Msg, service.TaskPDFRenderer{Profiles: c.applicant})
	if err != nil {
		var rpc *connect.Error
		if errors.As(err, &rpc) && rpc.Code() == connect.CodeInvalidArgument {
			return nil, rpc
		}
		return nil, c.taskReadError(err, "document preparation failed")
	}
	res := connect.NewResponse(out)
	res.Header().Set("Cache-Control", "private, no-store")
	return res, nil
}
