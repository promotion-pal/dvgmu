package center

import (
	"context"
	"errors"
	"slices"
	"strings"

	"connectrpc.com/connect"

	mdmenum "fesmu/contract/mdm/enum"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/proto"
)

func audienceDenied() error {
	return connect.NewError(connect.CodePermissionDenied, errors.New("нет доступа к выбранной аудитории"))
}

func badAudience(message string) error {
	return connect.NewError(connect.CodeInvalidArgument, errors.New(message))
}

func audienceAvailable(a *pb.Access) bool {
	return a.GetGlobal() || len(a.GetFacultyCodes()) > 0 || len(a.GetDepartmentIds()) > 0
}

func allowedFaculty(a *pb.Access, id int32) bool {
	return id > 0 && id <= 99 && (a.GetGlobal() || slices.Contains(a.GetFacultyCodes(), id))
}

func validDepartment(id int32) bool {
	_, ok := mdmenum.UserEmployeeDepartment_name[id]
	return id > 0 && ok
}

func allowedDepartment(a *pb.Access, id int32) bool {
	return validDepartment(id) && (a.GetGlobal() || slices.Contains(a.GetDepartmentIds(), id))
}

func staffRoles(roles []mdmenum.UserRole) bool {
	return slices.Contains(roles, mdmenum.UserRole_USER_ROLE_STAFF) || slices.Contains(roles, mdmenum.UserRole_USER_ROLE_TEACHER)
}

func (c *Center) access(ctx context.Context, id string) (*pb.Access, error) {
	u, err := c.activeProfile(ctx, id)
	if err != nil {
		return nil, err
	}
	if u == nil {
		return nil, audienceDenied()
	}
	if slices.Contains(u.Roles, mdmenum.UserRole_USER_ROLE_ADMIN) {
		return &pb.Access{Admin: true, Global: true}, nil
	}
	a := new(pb.Access)
	if !staffRoles(u.GetRoles()) {
		return a, nil
	}
	var row struct{ Scope []byte }
	if err := c.db.WithContext(ctx).Raw("SELECT scope FROM notification_grants WHERE user_uuid=?", id).Scan(&row).Error; err != nil {
		return nil, err
	}
	if err := proto.Unmarshal(row.Scope, a); err != nil {
		return nil, err
	}
	a.Admin = false
	return a, nil
}

func (c *Center) GetAccess(ctx context.Context, _ *connect.Request[pb.Empty]) (*connect.Response[pb.Access], error) {
	a, err := c.access(ctx, userID(ctx))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(a), nil
}

func (c *Center) requireGrantAdmin(ctx context.Context) error {
	a, err := c.access(ctx, userID(ctx))
	if err != nil {
		return err
	}
	if !a.Admin {
		return audienceDenied()
	}
	return nil
}

func (c *Center) ListGrants(ctx context.Context, _ *connect.Request[pb.Empty]) (*connect.Response[pb.Grants], error) {
	if err := c.requireGrantAdmin(ctx); err != nil {
		return nil, err
	}
	var rows []struct {
		UserUUID string
		FullName string
		Scope    []byte
	}
	if err := c.db.WithContext(ctx).Raw("SELECT user_uuid, full_name, scope FROM notification_grants ORDER BY full_name, user_uuid").Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := new(pb.Grants)
	for _, r := range rows {
		a := new(pb.Access)
		if err := proto.Unmarshal(r.Scope, a); err != nil {
			return nil, err
		}
		out.Items = append(out.Items, &pb.Grant{Person: &pb.Person{Uuid: r.UserUUID, Name: r.FullName}, Access: a})
	}
	return connect.NewResponse(out), nil
}

func (c *Center) SetGrant(ctx context.Context, req *connect.Request[pb.Grant]) (*connect.Response[pb.Empty], error) {
	if err := c.requireGrantAdmin(ctx); err != nil {
		return nil, err
	}
	id := req.Msg.GetPerson().GetUuid()
	a := req.Msg.GetAccess()
	if !validUUID(id) || a.GetAdmin() {
		return nil, badAudience("некорректный получатель или уровень доступа")
	}
	db := c.db.WithContext(ctx)
	if !audienceAvailable(a) {
		if err := db.Exec("DELETE FROM notification_grants WHERE user_uuid=?", id).Error; err != nil {
			return nil, err
		}
		return connect.NewResponse(&pb.Empty{}), nil
	}
	if a.Global && (len(a.FacultyCodes) > 0 || len(a.DepartmentIds) > 0) {
		return nil, badAudience("выберите весь университет или отдельные аудитории")
	}
	if len(a.FacultyCodes) > 99 || len(a.DepartmentIds) > len(mdmenum.UserEmployeeDepartment_name) {
		return nil, badAudience("слишком много разрешений")
	}
	for _, code := range a.FacultyCodes {
		if code < 1 || code > 99 {
			return nil, badAudience("некорректный код факультета")
		}
	}
	for _, id := range a.DepartmentIds {
		if !validDepartment(id) {
			return nil, badAudience("неизвестное подразделение")
		}
	}
	u, err := c.activeProfile(ctx, id)
	if err != nil {
		return nil, err
	}
	if !staffRoles(u.GetRoles()) || slices.Contains(u.GetRoles(), mdmenum.UserRole_USER_ROLE_ADMIN) {
		return nil, badAudience("выберите активного сотрудника или преподавателя без роли администратора")
	}
	name := strings.Join(strings.Fields(u.LastName+" "+u.FirstName+" "+u.GetPatronymic()), " ")
	scope := &pb.Access{Global: a.Global, FacultyCodes: slices.Clone(a.FacultyCodes), DepartmentIds: slices.Clone(a.DepartmentIds)}
	slices.Sort(scope.FacultyCodes)
	slices.Sort(scope.DepartmentIds)
	scope.FacultyCodes = slices.Compact(scope.FacultyCodes)
	scope.DepartmentIds = slices.Compact(scope.DepartmentIds)
	data, err := proto.Marshal(scope)
	if err != nil {
		return nil, err
	}
	if err := db.Exec(`INSERT INTO notification_grants(user_uuid, full_name, scope, granted_by)
 VALUES(?,?,?,?) ON CONFLICT (user_uuid) DO UPDATE SET full_name=excluded.full_name, scope=excluded.scope,
 granted_by=excluded.granted_by, updated_at=now()`, id, name, data, userID(ctx)).Error; err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.Empty{}), nil
}
