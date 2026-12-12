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
	out, err := h.service.CoursePlans(ctx, req.Msg)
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
	return h.saveCoursePlan(ctx, req.Msg.Plan, false)
}

func (h *Handler) CoursePlanPreview(ctx context.Context, req *connect.Request[rpc.CoursePlanSaveRequest]) (*connect.Response[rpc.CoursePlanSaveResponse], error) {
	return h.saveCoursePlan(ctx, req.Msg.Plan, true)
}

func (h *Handler) CoursePlanDelete(ctx context.Context, req *connect.Request[rpc.CoursePlanDeleteRequest]) (*connect.Response[rpc.CoursePlanDeleteResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit && actor.CanEditCatalog); err != nil {
		return nil, err
	}
	if err := h.service.DeleteCoursePlan(ctx, req.Msg, actor); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.CoursePlanDeleteResponse{}), nil
}

func (h *Handler) saveCoursePlan(ctx context.Context, plan *rpc.CoursePlan, preview bool) (*connect.Response[rpc.CoursePlanSaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit && actor.CanEditCatalog); err != nil {
		return nil, err
	}
	checked := make(map[string]bool)
	for _, d := range plan.GetDisciplines() {
		id := d.GetInstructorId()
		if !checked[id] {
			if err := h.checkInstructor(ctx, id); err != nil {
				return nil, err
			}
			checked[id] = true
		}
	}
	save := h.service.SaveCoursePlan
	if preview {
		save = h.service.PreviewCoursePlan
	}
	p, err := save(ctx, plan)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.CoursePlanSaveResponse{Plan: p}), nil
}
