package campus

import (
	"context"
	"errors"
	"strconv"

	"connectrpc.com/connect"

	"dvgmu/api/internal/modules/campus/dormitory/storage"
	du "dvgmu/api/internal/modules/campus/dormitory/utils"
	"dvgmu/api/internal/modules/campus/identity"
	p "fesmu/contract/fesmu/campus/portal"
	e "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
)

func (m *Module) MDMStudentsByUserID(ctx context.Context, id int64) ([]*e.Student, error) {
	v, err := m.profile(ctx, id)
	if err != nil {
		return nil, err
	}
	if !activeStudent(v.Student) {
		return nil, nil
	}
	return []*e.Student{v.Student}, nil
}

func (m *Module) MDMStudentsByRecordBook(ctx context.Context, book string) ([]*e.Student, error) {
	row, err := m.enrollmentByBook(ctx, nil, book)
	if err != nil || row == nil {
		return nil, err
	}
	return []*e.Student{row.Student}, nil
}

func (m *Module) MDMUsersFullSearch(ctx context.Context, q string) ([]*e.UserFull, error) {
	var current []int64
	if err := m.db.WithContext(ctx).Table("campus_residences").Pluck("user_id", &current).Error; err != nil {
		return nil, err
	}
	residents := make(map[int64]bool, len(current))
	for _, id := range current {
		residents[id] = true
	}
	a, err := m.enrollments(ctx, &p.StudentsRequest{Query: q}, nil, "", residents)
	if err != nil {
		return nil, err
	}
	seen := make(map[int64]bool)
	var ids []int64
	unique := a[:0]
	for _, v := range a {
		if seen[v.User.Id] {
			continue
		}
		seen[v.User.Id] = true
		ids = append(ids, v.User.Id)
		unique = append(unique, v)
		if len(ids) == 60 {
			break
		}
	}
	a = unique
	rooms, err := m.MDMDormitoriesByUserIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	for _, v := range a {
		for _, room := range rooms {
			if v.User.Id == room.UserId {
				v.Dormitory = room
			}
		}
	}
	return a, nil
}

func (m *Module) MDMUsersByIDs(ctx context.Context, ids []int64) ([]*e.User, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if len(ids) == 1 {
		v, err := m.profile(ctx, ids[0])
		if connect.CodeOf(err) == connect.CodeNotFound {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		return []*e.User{v.User}, nil
	}
	list, err := m.search(ctx, &p.StudentsRequest{})
	if err != nil {
		return nil, err
	}
	users := map[int64]*e.User{}
	for _, v := range list {
		users[v.User.Id] = v.User
	}
	var out []*e.User
	for _, id := range ids {
		if u := users[id]; u != nil {
			out = append(out, u)
		}
	}
	return out, nil
}

func (m *Module) MDMDormitoriesByUserIDs(ctx context.Context, ids []int64) ([]*e.Dormitory, error) {
	var rows []struct {
		UserID   int64
		Building int32
		Room     string
	}
	if len(ids) == 0 {
		return nil, nil
	}
	if err := m.db.WithContext(ctx).Table("campus_residences").Where("user_id IN ?", ids).Find(&rows).Error; err != nil {
		return nil, err
	}
	var a []*e.Dormitory
	for _, r := range rows {
		a = append(a, &e.Dormitory{UserId: r.UserID, Building: en.UserDormitoryBuilding(r.Building), Room: r.Room})
	}
	return a, nil
}

func (m *Module) Profile(ctx context.Context, _ *connect.Request[p.ProfileRequest]) (*connect.Response[p.ProfileResponse], error) {
	id, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	v, err := m.profile(ctx, id)
	if err != nil {
		return nil, err
	}
	rooms, err := m.MDMDormitoriesByUserIDs(ctx, []int64{id})
	if err != nil {
		return nil, err
	}
	if len(rooms) > 0 {
		v.Dormitory = rooms[0]
	}
	return connect.NewResponse(&p.ProfileResponse{Profile: v}), nil
}

func (m *Module) ResidenceSave(ctx context.Context, r *connect.Request[p.ResidenceRequest]) (*connect.Response[p.ProfileResponse], error) {
	if !can(ctx, "dormitory.manage") {
		return nil, denied
	}
	a := r.Msg.Residence
	if a.GetUserId() <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, du.ErrInvalidRegistration)
	}
	v, err := m.profile(ctx, a.UserId)
	if err != nil {
		return nil, err
	}
	var room int32
	if a.Room != "" || a.Building != 0 {
		n, parseErr := strconv.Atoi(a.Room)
		if !activeStudent(v.Student) || a.Building < 2 || a.Building > 4 || parseErr != nil || n < 100 || n > 5099 {
			return nil, connect.NewError(connect.CodeInvalidArgument, du.ErrInvalidRegistration)
		}
		room = int32(n)
		v.Dormitory = &e.Dormitory{UserId: a.UserId, Building: a.Building, Room: strconv.Itoa(n)}
	}
	err = storage.NewRegistrationStorage(m.db).SaveResidence(ctx, a.UserId, int32(a.Building), room, r.Msg.GetConfirmEviction())
	switch {
	case errors.Is(err, du.ErrDutyDisabled), errors.Is(err, du.ErrEvictionConfirmation):
		return nil, connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, du.ErrDutySlotTaken), errors.Is(err, du.ErrDutyMonthTaken):
		return nil, connect.NewError(connect.CodeAlreadyExists, err)
	case err != nil:
		return nil, err
	}
	return connect.NewResponse(&p.ProfileResponse{Profile: v}), nil
}
