package center

import (
	"context"
	"slices"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	pb "fesmu/contract/notification/service"
)

func (c *Center) SearchDirectory(ctx context.Context, req *connect.Request[pb.DirectoryQuery]) (*connect.Response[pb.Directory], error) {
	a, err := c.access(ctx, userID(ctx))
	if err != nil {
		return nil, err
	}
	if !audienceAvailable(a) || req.Msg.GrantCandidates && !a.Admin {
		return nil, audienceDenied()
	}
	q := req.Msg
	query := strings.Join(strings.Fields(q.Query), " ")
	limit := q.Limit
	if limit == 0 {
		limit = 30
	}
	if limit < 1 || limit > 100 || q.Offset < 0 || utf8.RuneCountInString(query) > 100 {
		return nil, badAudience("некорректные параметры поиска")
	}
	out := new(pb.Directory)
	if q.IncludeFacets {
		if err := c.fillAudienceFacets(ctx, a, out); err != nil {
			return nil, err
		}
	}
	if a.Global && !q.GrantCandidates {
		page, err := c.directoryPage(ctx, &mdm.UserDirectoryFetchRequest{Query: query, Offset: q.Offset, Limit: limit})
		if err != nil {
			return nil, err
		}
		for _, u := range page.Users {
			out.People = append(out.People, directoryPerson(a, u))
		}
		out.NextOffset = page.NextOffset
		return connect.NewResponse(out), nil
	}
	people := map[string]*pb.Person{}
	add := func(u *mdm.UserDirectoryEntry) {
		if q.GrantCandidates && (!staffRoles(u.Roles) || slices.Contains(u.Roles, mdmenum.UserRole_USER_ROLE_ADMIN)) {
			return
		}
		if p := directoryPerson(a, u); p != nil {
			people[u.Uuid] = p
		}
	}
	if q.GrantCandidates {
		for _, role := range []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_STAFF, mdmenum.UserRole_USER_ROLE_TEACHER} {
			if err := c.walkDirectory(ctx, &mdm.UserDirectoryFetchRequest{Query: query, Role: role}, add); err != nil {
				return nil, err
			}
		}
	} else if err := c.walkScopes(ctx, a.FacultyCodes, a.DepartmentIds, query, add); err != nil {
		return nil, err
	}
	if int(q.Offset) < len(people) {
		items := sortedPeople(people)
		slices.SortStableFunc(items, func(a, b *pb.Person) int { return strings.Compare(a.Name, b.Name) })
		end := min(len(items), int(q.Offset)+int(limit))
		out.People = items[q.Offset:end]
		if end < len(items) {
			out.NextOffset = int32(end)
		}
	}
	return connect.NewResponse(out), nil
}

func (c *Center) fillAudienceFacets(ctx context.Context, a *pb.Access, out *pb.Directory) error {
	for id := range mdmenum.UserEmployeeDepartment_name {
		if allowedDepartment(a, id) {
			out.DepartmentIds = append(out.DepartmentIds, id)
		}
	}
	slices.Sort(out.DepartmentIds)
	if !a.Global && len(a.FacultyCodes) == 0 {
		return nil
	}
	page, err := c.directoryPage(ctx, &mdm.UserDirectoryFetchRequest{ProfileKind: "student", ActiveStudentsOnly: true, IncludeFacets: true, Limit: 1})
	if err != nil {
		return err
	}
	for _, f := range page.StudentFacets {
		if allowedFaculty(a, f.FacultyCode) {
			out.Facets = append(out.Facets, &pb.Facet{FacultyCode: f.FacultyCode, FacultyName: f.FacultyName, Course: f.Course, Group: f.Group})
		}
	}
	return nil
}
