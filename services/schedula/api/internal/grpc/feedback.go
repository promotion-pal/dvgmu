package grpc

import (
	"context"

	"connectrpc.com/connect"

	rpc "fesmu/contract/schedula/service"
)

func (h *Handler) FeedbackStatusFetch(ctx context.Context, req *connect.Request[rpc.FeedbackStatusFetchRequest]) (*connect.Response[rpc.FeedbackStatusFetchResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.Student); err != nil {
		return nil, err
	}
	result, err := h.service.FeedbackStatus(ctx, req.Msg.GetEventId(), actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) FeedbackSubmit(ctx context.Context, req *connect.Request[rpc.FeedbackSubmitRequest]) (*connect.Response[rpc.FeedbackSubmitResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.Student); err != nil {
		return nil, err
	}
	if err := h.service.SubmitFeedback(ctx, req.Msg, actor); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.FeedbackSubmitResponse{}), nil
}

func (h *Handler) FeedbackFetch(ctx context.Context, req *connect.Request[rpc.FeedbackFetchRequest]) (*connect.Response[rpc.FeedbackFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanViewFeedback); err != nil {
		return nil, err
	}
	result, err := h.service.Feedback(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	names := make(map[string]string)
	for _, entry := range result.Entries {
		if id := entry.GetInstructor().GetId(); id != "" {
			names[id] = ""
		}
	}
	if err := h.loadInstructorNames(ctx, names); err != nil {
		return nil, err
	}
	for _, entry := range result.Entries {
		if entry.Instructor != nil {
			entry.Instructor.Name = names[entry.Instructor.Id]
		}
	}
	return connect.NewResponse(result), nil
}
