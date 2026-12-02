package grpc

import (
	"context"
	"maps"
	"slices"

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
	ids := make(map[string]struct{})
	for _, entry := range result.Entries {
		if id := entry.GetInstructor().GetId(); id != "" {
			ids[id] = struct{}{}
		}
	}
	if len(ids) != 0 {
		instructors, err := h.instructors(ctx, slices.Sorted(maps.Keys(ids)))
		if err != nil {
			return nil, err
		}
		names := make(map[string]string, len(instructors))
		for _, instructor := range instructors {
			names[instructor.Id] = instructor.Name
		}
		for _, entry := range result.Entries {
			if entry.Instructor != nil {
				entry.Instructor.Name = names[entry.Instructor.Id]
			}
		}
	}
	return connect.NewResponse(result), nil
}
