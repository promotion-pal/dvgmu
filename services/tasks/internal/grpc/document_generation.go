package grpc

import (
	"context"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
)

func (c *DocumentTemplateController) ListDocumentScenarios(_ context.Context, _ *connect.Request[api.ListDocumentScenariosRequest]) (*connect.Response[api.ListDocumentScenariosResponse], error) {
	list, err := c.Service.ListScenarios()
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(list), nil
}

func (c *DocumentTemplateController) GetDocumentSources(_ context.Context, req *connect.Request[api.DocumentTarget]) (*connect.Response[api.DocumentSourcesResponse], error) {
	sources, err := c.Service.Sources(req.Msg)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(&api.DocumentSourcesResponse{Sources: sources}), nil
}

func (c *DocumentTemplateController) PreviewDocument(ctx context.Context, req *connect.Request[api.PreviewDocumentRequest]) (*connect.Response[api.DocumentResult], error) {
	result, err := c.Service.Preview(ctx, req.Msg)
	if err != nil {
		return nil, c.rpcError(err)
	}
	return connect.NewResponse(result), nil
}
