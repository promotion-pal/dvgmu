package center

import (
	"context"
	"maps"
	"slices"
	"strings"
	"unicode/utf8"

	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	pb "fesmu/contract/notification/service"
)

func validateAudience(a *pb.Access, audience *pb.Audience) error {
	if !audienceAvailable(a) || audience.GetEveryone() && !a.Global {
		return audienceDenied()
	}
	if audience.GetEveryone() && (len(audience.UserUuids) > 0 || len(audience.Students) > 0 || len(audience.DepartmentIds) > 0) {
		return badAudience("выберите весь университет или отдельные аудитории")
	}
	if len(audience.GetStudents()) > 1000 || len(audience.GetDepartmentIds()) > len(mdmenum.UserEmployeeDepartment_name) {
		return badAudience("слишком много условий рассылки")
	}
	for _, f := range audience.GetStudents() {
		if !allowedFaculty(a, f.GetFacultyCode()) {
			return audienceDenied()
		}
		if f.Course < 0 || f.Course > 6 || f.Group != strings.TrimSpace(f.Group) || utf8.RuneCountInString(f.Group) > 255 {
			return badAudience("проверьте курс и группу")
		}
	}
	for _, id := range audience.GetDepartmentIds() {
		if !allowedDepartment(a, id) {
			return audienceDenied()
		}
	}
	for _, uuid := range audience.GetUserUuids() {
		if !validUUID(uuid) {
			return badAudience("некорректный идентификатор получателя")
		}
	}
	return nil
}

func currentEnrollment(st *mdm.UserDirectoryStudent) bool {
	switch st.GetStatus() {
	case mdmenum.UserStudentStatus_USER_STUDENT_STATUS_UNSPECIFIED, mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING,
		mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED, mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED:
		return true
	}
	return false
}

func directoryPerson(a *pb.Access, u *mdm.UserDirectoryEntry) *pb.Person {
	p := &pb.Person{Uuid: u.Uuid, Name: u.FullName}
	for _, st := range u.Students {
		if !currentEnrollment(st) || !allowedFaculty(a, st.GetFacultyCode()) {
			continue
		}
		p.Detail = st.FacultyName
		if st.Group != "" {
			if p.Detail != "" {
				p.Detail += " · "
			}
			p.Detail += "группа " + st.Group
		}
		return p
	}
	for _, emp := range u.Employees {
		if !allowedDepartment(a, int32(emp.GetDepartment())) {
			continue
		}
		p.Detail = emp.Position
		return p
	}
	if a.Global {
		return p
	}
	return nil
}

func inSelection(u *mdm.UserDirectoryEntry, audience *pb.Audience) bool {
	for _, emp := range u.Employees {
		if slices.Contains(audience.GetDepartmentIds(), int32(emp.GetDepartment())) {
			return true
		}
	}
	for _, st := range u.Students {
		if !currentEnrollment(st) {
			continue
		}
		for _, f := range audience.GetStudents() {
			if st.FacultyCode == f.FacultyCode && (f.Course == 0 || f.Course == st.Course) && (f.Group == "" || strings.EqualFold(f.Group, st.Group)) {
				return true
			}
		}
	}
	return false
}

func (c *Center) activeRecipients(ctx context.Context, ids []string) ([]*pb.Person, error) {
	return c.recipients(ctx, &pb.Access{Global: true}, &pb.Audience{UserUuids: ids})
}

func (c *Center) recipients(ctx context.Context, a *pb.Access, audience *pb.Audience) ([]*pb.Person, error) {
	return c.selectRecipients(ctx, a, audience, nil, true)
}

func (c *Center) currentRecipients(ctx context.Context, a *pb.Access, audience *pb.Audience, limitTo []string) ([]*pb.Person, error) {
	return c.selectRecipients(ctx, a, audience, limitTo, false)
}

func (c *Center) selectRecipients(ctx context.Context, a *pb.Access, audience *pb.Audience, limitTo []string, strict bool) ([]*pb.Person, error) {
	if err := validateAudience(a, audience); err != nil {
		return nil, err
	}
	explicit := make(map[string]bool, len(audience.GetUserUuids()))
	for _, id := range audience.GetUserUuids() {
		explicit[id] = true
	}
	people := map[string]*pb.Person{}
	add := func(u *mdm.UserDirectoryEntry) {
		if !audience.GetEveryone() && !explicit[u.Uuid] && !inSelection(u, audience) {
			return
		}
		if p := directoryPerson(a, u); p != nil {
			people[u.Uuid] = p
		}
	}

	ids := limitTo
	if ids == nil {
		ids = slices.Collect(maps.Keys(explicit))
	}
	for chunk := range slices.Chunk(ids, directoryPageSize) {
		q := &mdm.UserDirectoryFetchRequest{UserUuids: chunk}
		if err := c.walkDirectory(ctx, q, func(u *mdm.UserDirectoryEntry) {
			if slices.Contains(chunk, u.Uuid) {
				add(u)
			}
		}); err != nil {
			return nil, err
		}
	}
	if strict && len(people) != len(explicit) {
		return nil, audienceDenied()
	}

	if limitTo == nil {
		if audience.GetEveryone() {
			if err := c.walkDirectory(ctx, &mdm.UserDirectoryFetchRequest{}, add); err != nil {
				return nil, err
			}
		}
		faculties := map[int32]bool{}
		for _, f := range audience.GetStudents() {
			faculties[f.FacultyCode] = true
		}
		if err := c.walkScopes(ctx, slices.Collect(maps.Keys(faculties)), audience.GetDepartmentIds(), "", add); err != nil {
			return nil, err
		}
	}
	if strict && len(people) == 0 {
		return nil, badAudience("выберите хотя бы одного действующего получателя")
	}
	return sortedPeople(people), nil
}

func sortedPeople(m map[string]*pb.Person) []*pb.Person {
	people := slices.Collect(maps.Values(m))
	slices.SortFunc(people, func(a, b *pb.Person) int { return strings.Compare(a.Uuid, b.Uuid) })
	return people
}

func (c *Center) walkScopes(ctx context.Context, faculties, departments []int32, query string, visit func(*mdm.UserDirectoryEntry)) error {
	for _, code := range faculties {
		q := &mdm.UserDirectoryFetchRequest{ProfileKind: "student", ActiveStudentsOnly: true, FacultyCode: code, Query: query}
		if err := c.walkDirectory(ctx, q, visit); err != nil {
			return err
		}
	}
	for _, department := range departments {
		q := &mdm.UserDirectoryFetchRequest{ProfileKind: "employee", EmployeeDepartment: mdmenum.UserEmployeeDepartment(department), Query: query}
		if err := c.walkDirectory(ctx, q, visit); err != nil {
			return err
		}
	}
	return nil
}
