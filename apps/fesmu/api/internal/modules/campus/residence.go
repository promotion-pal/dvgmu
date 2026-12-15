package campus

import (
	"context"
	"strconv"

	"connectrpc.com/connect"

	du "dvgmu/api/internal/modules/campus/dormitory/utils"
	"dvgmu/api/internal/modules/campus/identity"
	p "fesmu/contract/campus/portal"
	e "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
)

func (m *Module) MDMStudentsByUserID(ctx context.Context, id int64) ([]*e.Student, error) {
	v, err := m.profile(ctx, id)
	if err != nil {
		return nil, err
	}
	if v.Student == nil {
		return nil, nil
	}
	return []*e.Student{v.Student}, nil
}

func (m *Module) MDMStudentsByRecordBook(ctx context.Context, book string) ([]*e.Student, error) {
	a, err := m.search(ctx, &p.StudentsRequest{Query: book})
	if err != nil {
		return nil, err
	}
	for _, v := range a {
		if v.Student.RecordBook == book {
			return []*e.Student{v.Student}, nil
		}
	}
	return nil, nil
}

func (m *Module) MDMUsersFullSearch(ctx context.Context, q string) ([]*e.UserFull, error) {
	a, err := m.search(ctx, &p.StudentsRequest{Query: q})
	if err != nil {
		return nil, err
	}
	if len(a) > 60 {
		a = a[:60]
	}
	var ids []int64
	for _, v := range a {
		ids = append(ids, v.User.Id)
	}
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
	db := m.db.WithContext(ctx)
	if a.Room == "" && a.Building == 0 {
		err = db.Exec("DELETE FROM campus_residences WHERE user_id=?", a.UserId).Error
	} else {
		n, e := strconv.Atoi(a.Room)
		if v.Student == nil || a.Building < 2 || a.Building > 4 || e != nil || n < 100 || n > 5099 {
			return nil, connect.NewError(connect.CodeInvalidArgument, du.ErrInvalidRegistration)
		}
		err = db.Exec("INSERT INTO campus_residences(user_id,building,room) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET building=excluded.building,room=excluded.room", a.UserId, a.Building, strconv.Itoa(n)).Error
		v.Dormitory = a
	}
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&p.ProfileResponse{Profile: v}), nil
}
