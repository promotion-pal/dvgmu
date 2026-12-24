package service

import (
	"context"
	"errors"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/storage"
	facilities "fesmu/contract/facilities/service"
	rpc "fesmu/contract/schedula/service"
)

func (a Actor) CanManageRooms(dep int32) bool {
	return IsDepartment(dep) && slices.Contains(a.HeadedDepartments, dep) && slices.Contains(a.AssignmentDepartments, dep)
}

func (s *Service) MyRooms(ctx context.Context, actor Actor, dep int32) (*rpc.MyRoomsFetchResponse, error) {
	if !actor.CanManageRooms(dep) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("нет доступа к аудиториям кафедры"))
	}
	out := &rpc.MyRoomsFetchResponse{}
	err := s.store.ReadWithRooms(ctx, func(tx *storage.Storage) error {
		rooms, err := tx.TeachingRooms(ctx, nil)
		if err != nil {
			return err
		}
		links, err := tx.DepartmentRooms(ctx)
		if err != nil {
			return err
		}
		departments := map[string][]int32{}
		for _, link := range links {
			departments[link.RoomID] = append(departments[link.RoomID], link.DepartmentID)
		}
		for _, r := range rooms {
			address := r.Site.Address
			if address == "" {
				address = r.Location
			}
			out.Rooms = append(out.Rooms, &rpc.TeachingRoom{
				Id: r.ID, Name: r.Name, Number: r.RoomNumber, Site: r.Site.Name, Address: address,
				Capacity: r.Capacity, DepartmentIds: departments[r.ID], Revision: r.DirectoryRevision,
			})
		}
		return nil
	})
	return out, err
}

func (s *Service) SaveMyRooms(ctx context.Context, actor Actor, in *rpc.MyRoomsSaveRequest) error {
	if !actor.CanManageRooms(in.DepartmentId) {
		return connect.NewError(connect.CodePermissionDenied, errors.New("нет доступа к аудиториям кафедры"))
	}
	changes := make([]*facilities.DepartmentRoomChange, 0, len(in.Changes))
	ids := make([]string, 0, len(in.Changes))
	versions := map[string]int64{}
	for _, c := range in.Changes {
		if c.GetRoomId() == "" || versions[c.RoomId] != 0 || c.ExpectedRevision <= 0 {
			return invalid("проверьте список аудиторий и их версии")
		}
		if c.Capacity != nil && (!c.Assigned || *c.Capacity < 1) {
			return invalid("укажите положительную вместимость закреплённой аудитории")
		}
		ids = append(ids, c.RoomId)
		versions[c.RoomId] = c.ExpectedRevision
		changes = append(changes, &facilities.DepartmentRoomChange{
			RoomId: c.RoomId, Assigned: c.Assigned, ExpectedRevision: c.ExpectedRevision, Capacity: c.Capacity,
		})
	}
	return s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		if len(ids) > 0 {
			rooms, err := tx.TeachingRooms(ctx, ids)
			if err != nil {
				return err
			}
			if len(rooms) != len(ids) {
				return invalid("список действующих аудиторий изменился, обновите его")
			}
			for _, room := range rooms {
				if room.DirectoryRevision != versions[room.ID] {
					return connect.NewError(connect.CodeAborted, errors.New("карточка аудитории изменилась, обновите список"))
				}
			}
		}
		return tx.SaveRoomSelection(ctx, actor.ID, in.DepartmentId, changes)
	})
}
