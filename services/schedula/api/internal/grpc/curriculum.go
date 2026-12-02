package grpc

import (
	"context"

	"connectrpc.com/connect"

	rpc "fesmu/contract/schedula/service"
)

func (h *Handler) CoursePlanFetch(ctx context.Context, req *connect.Request[rpc.CoursePlanFetchRequest]) (*connect.Response[rpc.CoursePlanFetchResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit); err != nil {
		return nil, err
	}
	out, err := h.service.CoursePlans(ctx, req.Msg.TermId)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	out.CanManage = actor.CanEditCatalog
	return connect.NewResponse(out), nil
}

func (h *Handler) FacultySave(ctx context.Context, req *connect.Request[rpc.FacultySaveRequest]) (*connect.Response[rpc.FacultySaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit && actor.CanEditCatalog); err != nil {
		return nil, err
	}
	f, err := h.service.SaveFaculty(ctx, req.Msg.Faculty)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.FacultySaveResponse{Faculty: f}), nil
}

func (h *Handler) CoursePlanSave(ctx context.Context, req *connect.Request[rpc.CoursePlanSaveRequest]) (*connect.Response[rpc.CoursePlanSaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit && actor.CanEditCatalog); err != nil {
		return nil, err
	}
	checked := make(map[string]bool)
	for _, d := range req.Msg.Plan.GetDisciplines() {
		id := d.GetInstructorId()
		if !checked[id] {
			if err := h.checkInstructor(ctx, id); err != nil {
				return nil, err
			}
			checked[id] = true
		}
	}
	p, err := h.service.SaveCoursePlan(ctx, req.Msg.Plan)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.CoursePlanSaveResponse{Plan: p}), nil
}
