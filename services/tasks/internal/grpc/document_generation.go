package grpc

import (
	"context"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
)

func (c *DocumentTemplateController) PreviewDocument(ctx context.Context, req *connect.Request[api.PreviewDocumentRequest]) (*connect.Response[api.DocumentResult], error) {
	result, err := c.Service.Preview(ctx, req.Msg)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(result), nil
}
