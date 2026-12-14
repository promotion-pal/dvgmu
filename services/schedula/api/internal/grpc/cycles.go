package grpc

import (
	"context"
	"slices"
	"strings"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	rpc "fesmu/contract/schedula/service"
)

func (h *Handler) CyclesFetch(ctx context.Context, req *connect.Request[rpc.CyclesFetchRequest]) (*connect.Response[rpc.CyclesFetchResponse], error) {
	actor := actorFromContext(ctx)
	var teachers []*pb.Instructor
	if dep := req.Msg.DepartmentId; dep != 0 && (req.Msg.CycleId != "" || len(req.Msg.CycleIds) > 0) {
		if err := require(slices.Contains(actor.CycleDepartments(), dep)); err != nil {
			return nil, err
		}
		var err error
		teachers, err = h.departmentInstructors(ctx, nil, dep)
		if err != nil {
			return nil, err
		}
	}
	out, err := h.service.Cycles(ctx, req.Msg, actor, teachers)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	names := make(map[string]string, len(teachers))
	if req.Msg.DepartmentId == 0 {
		for _, cycle := range out.Cycles {
			for _, day := range cycle.Days {
				for _, teacher := range day.Event.AssignedInstructors {
					names[teacher.Id] = ""
				}
			}
		}
		if err := h.loadInstructorNames(ctx, names); err != nil {
			return nil, err
		}
	} else {
		for _, teacher := range teachers {
			names[teacher.Id] = teacher.Name
		}
	}
	for _, cycle := range out.Cycles {
		for _, day := range cycle.Days {
			labels := make([]string, 0, len(day.Event.AssignedInstructors))
			for _, teacher := range day.Event.AssignedInstructors {
				teacher.Name = names[teacher.Id]
				labels = append(labels, teacher.Name)
			}
			day.Event.InstructorName = strings.Join(labels, ", ")
		}
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) CyclePlan(ctx context.Context, req *connect.Request[rpc.CyclePlanRequest]) (*connect.Response[rpc.CyclePlanResponse], error) {
	if err := h.service.PlanCycles(ctx, req.Msg, actorFromContext(ctx)); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.CyclePlanResponse{}), nil
}

func (h *Handler) CycleAssign(ctx context.Context, req *connect.Request[rpc.CycleAssignRequest]) (*connect.Response[rpc.CycleAssignResponse], error) {
	actor := actorFromContext(ctx)
	dep := req.Msg.DepartmentId
	if err := require(slices.Contains(actor.CycleDepartments(), dep)); err != nil {
		return nil, err
	}
	teachers, err := h.departmentInstructors(ctx, nil, dep)
	if err != nil {
		return nil, err
	}
	out, err := h.service.AssignCycles(ctx, req.Msg, actor, teachers)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}
