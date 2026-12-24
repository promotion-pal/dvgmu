package rooms

import (
	"context"
	"slices"
	"strings"

	"connectrpc.com/connect"
	pb "fesmu/contract/facilities/service"
	mdm "fesmu/contract/mdm/enum"
	"gorm.io/gorm"
)

// DepartmentRoomsApply changes one department's membership, never replacing other departments.
func (s *Service) DepartmentRoomsApply(ctx context.Context, req *connect.Request[pb.DepartmentRoomsApplyRequest]) (*connect.Response[pb.DepartmentRoomsApplyResponse], error) {
	dep := req.Msg.DepartmentId
	if !strings.HasPrefix(mdm.UserEmployeeDepartment_name[dep], "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_") {
		return nil, invalid("выберите кафедру")
	}
	out := &pb.DepartmentRoomsApplyResponse{}
	err := s.write(ctx, func(tx *gorm.DB) error {
		seen := map[string]bool{}
		for _, change := range req.Msg.Changes {
			id := change.GetRoomId()
			if id == "" || seen[id] || change.ExpectedRevision <= 0 {
				return invalid("проверьте список аудиторий и их версии")
			}
			seen[id] = true
			record, err := updateRoom(tx, id, func(record *pb.RoomRecord) error {
				if record.Room == nil {
					return roomNotFound()
				}
				if record.Revision != change.ExpectedRevision {
					return changedRoom()
				}
				if err := checkTeachingSite(tx, record.Room, record.Archived); err != nil {
					return err
				}
				if change.Capacity != nil {
					if !change.Assigned || *change.Capacity < 1 {
						return invalid("укажите положительную вместимость закреплённой аудитории")
					}
					record.Room.Capacity = change.Capacity
				}
				ids := record.Room.GetDepartments().GetIds()
				if change.Assigned {
					ids = append(ids, dep)
				} else {
					ids = slices.DeleteFunc(ids, func(id int32) bool { return id == dep })
				}
				return setDepartments(record, ids)
			})
			if err != nil {
				return err
			}
			out.Rooms = append(out.Rooms, record)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(out), nil
}
