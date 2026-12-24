package storage

import (
	"context"
	"errors"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	facilities "fesmu/contract/facilities/service"
)

func (s *Storage) PendingRoomDepartments(ctx context.Context, user string, deps []int32) ([]int32, error) {
	var reviewed []int32
	err := s.db.WithContext(ctx).Table("department_room_reviews").Where("user_id = ?", user).Pluck("department_id", &reviewed).Error
	return slices.DeleteFunc(slices.Clone(deps), func(id int32) bool { return slices.Contains(reviewed, id) }), err
}

// In standalone installations the local room row is the source of the capacity.
func (s *Storage) TeachingRooms(ctx context.Context, ids []string) ([]models.Room, error) {
	var rooms []models.Room
	q := s.activeRooms(ctx).Where(`rooms.id <> ? AND NOT COALESCE("Site".archived, false)`, models.RemoteRoomID)
	if len(ids) > 0 {
		q = q.Where("rooms.id IN ?", ids)
	}
	if s.directory == nil {
		q = q.Select("rooms.*, rooms.xmin::text::bigint AS directory_revision")
	}
	err := q.Find(&rooms).Error
	return rooms, err
}

func (s *Storage) SaveRoomSelection(ctx context.Context, user string, dep int32, changes []*facilities.DepartmentRoomChange) error {
	if len(changes) > 0 {
		if s.directory != nil {
			if err := s.applyDirectoryRooms(ctx, dep, changes); err != nil {
				return err
			}
		} else {
			for _, c := range changes {
				if _, err := s.SetDepartmentRoom(ctx, dep, c.RoomId, c.Assigned); err != nil {
					return err
				}
				if c.Capacity != nil {
					if err := s.db.WithContext(ctx).Table("rooms").Where("id = ?", c.RoomId).Update("capacity", *c.Capacity).Error; err != nil {
						return err
					}
				}
			}
		}
	}
	return s.db.WithContext(ctx).Exec("INSERT INTO department_room_reviews(user_id,department_id) VALUES (?,?) ON CONFLICT DO NOTHING", user, dep).Error
}

func (s *Storage) applyDirectoryRooms(ctx context.Context, dep int32, changes []*facilities.DepartmentRoomChange) error {
	d := s.directory
	res, err := d.client.DepartmentRoomsApply(ctx, signed(&facilities.DepartmentRoomsApplyRequest{DepartmentId: dep, Changes: changes}, d.token))
	if err != nil {
		switch connect.CodeOf(err) {
		case connect.CodeInvalidArgument, connect.CodeFailedPrecondition, connect.CodeNotFound:
			return err
		}
		return directoryError(err)
	}
	if len(res.Msg.Rooms) != len(changes) {
		return connect.NewError(connect.CodeUnavailable, errors.New("реестр вернул неполный список аудиторий"))
	}
	for _, record := range res.Msg.Rooms {
		if err := s.projectRoom(ctx, record); err != nil {
			return err
		}
	}
	return nil
}
