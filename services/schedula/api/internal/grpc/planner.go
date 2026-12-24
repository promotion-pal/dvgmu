package grpc

import (
	"context"
	"slices"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	rpc "fesmu/contract/schedula/service"
)

func (h *Handler) GroupWeekFetch(ctx context.Context, req *connect.Request[rpc.GroupWeekFetchRequest]) (*connect.Response[rpc.GroupWeekFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	out, err := h.service.GroupWeek(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) LectureHallsFetch(ctx context.Context, req *connect.Request[rpc.LectureHallsFetchRequest]) (*connect.Response[rpc.LectureHallsFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	out, err := h.service.LectureHalls(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) LectureHallAssign(ctx context.Context, req *connect.Request[rpc.LectureHallAssignRequest]) (*connect.Response[rpc.LectureHallAssignResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	if err := h.service.AssignLectureHall(ctx, req.Msg); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.LectureHallAssignResponse{}), nil
}

func (h *Handler) boardInstructors(ctx context.Context, dep int32) ([]*pb.Instructor, error) {
	if err := require(slices.Contains(actorFromContext(ctx).AssignmentDepartments, dep)); err != nil {
		return nil, err
	}
	return h.departmentInstructors(ctx, nil, dep)
}

func (h *Handler) DepartmentBoardFetch(ctx context.Context, req *connect.Request[rpc.DepartmentBoardFetchRequest]) (*connect.Response[rpc.DepartmentBoardFetchResponse], error) {
	department := req.Msg.DepartmentId
	if err := require(slices.Contains(actorFromContext(ctx).AssignmentDepartments, department)); err != nil {
		return nil, err
	}
	var teachers []*pb.Instructor
	if !req.Msg.GetTermsOnly() {
		var err error
		teachers, err = h.departmentInstructors(ctx, nil, department)
		if err != nil {
			return nil, err
		}
	}
	out, err := h.service.DepartmentBoard(ctx, req.Msg, teachers)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) DepartmentMakeup(ctx context.Context, req *connect.Request[rpc.DepartmentMakeupRequest]) (*connect.Response[rpc.DepartmentMakeupResponse], error) {
	teachers, err := h.boardInstructors(ctx, req.Msg.DepartmentId)
	if err != nil {
		return nil, err
	}
	result, err := h.service.DepartmentMakeup(ctx, req.Msg, actorFromContext(ctx), teachers)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) DepartmentAssign(ctx context.Context, req *connect.Request[rpc.DepartmentAssignRequest]) (*connect.Response[rpc.DepartmentAssignResponse], error) {
	teachers, err := h.boardInstructors(ctx, req.Msg.Board.GetDepartmentId())
	if err != nil {
		return nil, err
	}
	result, err := h.service.AssignDepartment(ctx, req.Msg, teachers)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) DepartmentRoomSave(ctx context.Context, req *connect.Request[rpc.DepartmentRoomSaveRequest]) (*connect.Response[rpc.DepartmentRoomSaveResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	if err := h.service.SetDepartmentRoom(ctx, req.Msg); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.DepartmentRoomSaveResponse{}), nil
}

func (h *Handler) DepartmentRoomReplace(ctx context.Context, req *connect.Request[rpc.DepartmentRoomReplaceRequest]) (*connect.Response[rpc.DepartmentRoomReplaceResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	if err := h.service.ReplaceDepartmentRoom(ctx, req.Msg); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.DepartmentRoomReplaceResponse{}), nil
}

func (h *Handler) MyRoomsFetch(ctx context.Context, req *connect.Request[rpc.MyRoomsFetchRequest]) (*connect.Response[rpc.MyRoomsFetchResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanManageRooms(req.Msg.DepartmentId)); err != nil {
		return nil, err
	}
	out, err := h.service.MyRooms(ctx, actor, req.Msg.DepartmentId)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) MyRoomsSave(ctx context.Context, req *connect.Request[rpc.MyRoomsSaveRequest]) (*connect.Response[rpc.MyRoomsSaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanManageRooms(req.Msg.DepartmentId)); err != nil {
		return nil, err
	}
	if err := h.service.SaveMyRooms(ctx, actor, req.Msg); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.MyRoomsSaveResponse{}), nil
}
