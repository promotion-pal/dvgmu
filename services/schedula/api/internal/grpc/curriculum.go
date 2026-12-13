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
	if out.CanManage {
		out.PlxDepartments, err = h.service.PLXDepartments(ctx)
		if err != nil {
			return nil, h.rpcError(ctx, err)
		}
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) PlxDepartmentSave(ctx context.Context, req *connect.Request[rpc.PlxDepartmentSaveRequest]) (*connect.Response[rpc.PlxDepartmentSaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit && actor.CanEditCatalog); err != nil {
		return nil, err
	}
	mapping, err := h.service.SavePLXDepartment(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.PlxDepartmentSaveResponse{Mapping: mapping}), nil
}

func (h *Handler) CoursePlanOptionsFetch(ctx context.Context, req *connect.Request[rpc.CoursePlanOptionsFetchRequest]) (*connect.Response[rpc.CoursePlanOptionsFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanReadPlanRows); err != nil {
		return nil, err
	}
	out, err := h.service.CoursePlanOptions(ctx, req.Msg.TermId)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) CoursePlanDisciplinesFetch(ctx context.Context, req *connect.Request[rpc.CoursePlanDisciplinesFetchRequest]) (*connect.Response[rpc.CoursePlanDisciplinesFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanReadPlanRows); err != nil {
		return nil, err
	}
	out, err := h.service.CoursePlanDisciplines(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) FacultySave(ctx context.Context, req *connect.Request[rpc.FacultySaveRequest]) (*connect.Response[rpc.FacultySaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit && actor.CanEditCatalog); err != nil {
		return nil, err
	}
	f, err := h.service.SaveFacultyForTerm(ctx, req.Msg.TermId, req.Msg.Faculty)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.FacultySaveResponse{Faculty: f}), nil
}

func (h *Handler) CoursePlanSave(ctx context.Context, req *connect.Request[rpc.CoursePlanSaveRequest]) (*connect.Response[rpc.CoursePlanSaveResponse], error) {
	return h.saveCoursePlan(ctx, req.Msg, false)
}

func (h *Handler) CoursePlanPreview(ctx context.Context, req *connect.Request[rpc.CoursePlanSaveRequest]) (*connect.Response[rpc.CoursePlanSaveResponse], error) {
	return h.saveCoursePlan(ctx, req.Msg, true)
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

func (h *Handler) saveCoursePlan(ctx context.Context, in *rpc.CoursePlanSaveRequest, preview bool) (*connect.Response[rpc.CoursePlanSaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit && actor.CanEditCatalog); err != nil {
		return nil, err
	}
	checked := make(map[string]bool)
	for _, plan := range []*rpc.CoursePlan{in.Plan, in.SecondPlan} {
		for _, d := range plan.GetDisciplines() {
			id := d.GetInstructorId()
			if !checked[id] {
				if err := h.checkInstructor(ctx, id); err != nil {
					return nil, err
				}
				checked[id] = true
			}
		}
	}
	out, err := h.service.SaveCoursePlans(ctx, in, preview)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}
