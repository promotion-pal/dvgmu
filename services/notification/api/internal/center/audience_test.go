package center

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"

	"connectrpc.com/connect"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/notification/service"
)

const (
	audienceAdmin   = "00000000-0000-4000-8000-000000000001"
	audienceAuthor  = "00000000-0000-4000-8000-000000000002"
	audienceStudent = "00000000-0000-4000-8000-000000000003"
	audienceOther   = "00000000-0000-4000-8000-000000000004"
)

type audienceUsers struct {
	serviceconnect.UserServiceClient
	users map[string]*mdmentity.User
}

func (u audienceUsers) UserFetchByUUID(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	user := u.users[req.Msg.Uuid]
	if user == nil {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("нет пользователя"))
	}
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: user}), nil
}

type audienceDirectory func(*mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse

func (d audienceDirectory) UserDirectoryFetch(_ context.Context, req *connect.Request[mdm.UserDirectoryFetchRequest]) (*connect.Response[mdm.UserDirectoryFetchResponse], error) {
	if req.Msg.UserStatus != mdmenum.UserStatus_USER_STATUS_ACTIVE || req.Msg.Limit < 1 || req.Msg.Limit > 200 || len(req.Msg.UserUuids) > 200 {
		return nil, errors.New("invalid or unscoped directory request")
	}
	return connect.NewResponse(d(req.Msg)), nil
}

func TestAudienceGrantsAndDirectory(t *testing.T) {
	users := audienceUsers{users: map[string]*mdmentity.User{
		audienceAdmin:   {Uuid: audienceAdmin, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_ADMIN}},
		audienceAuthor:  {Uuid: audienceAuthor, LastName: "Иванова", Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_TEACHER}},
		audienceStudent: {Uuid: audienceStudent, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_STUDENT}},
	}}
	c := &Center{db: testDB(t), users: users, directory: audienceDirectory(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		out := &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind}
		if q.IncludeFacets {
			out.StudentFacets = []*mdm.UserDirectoryStudentFacet{{FacultyCode: 1, Group: "102"}, {FacultyCode: 3, Group: "301"}}
		} else if q.Role != 0 {
			out.Users = []*mdm.UserDirectoryEntry{
				{Uuid: audienceAuthor, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_TEACHER}},
				{Uuid: audienceAdmin, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_ADMIN, mdmenum.UserRole_USER_ROLE_STAFF}},
			}
		} else {
			out.Users = []*mdm.UserDirectoryEntry{
				{Uuid: audienceStudent, FullName: "А", Students: []*mdm.UserDirectoryStudent{{FacultyCode: 3, Group: "301"}, {FacultyCode: 1, Group: "102"}}},
				{Uuid: audienceOther, FullName: "Б", Employees: []*mdm.UserDirectoryEmployee{{Department: 2}}},
				{Uuid: audienceAuthor, FullName: "В", Employees: []*mdm.UserDirectoryEmployee{{Department: 1}}},
			}
		}
		return out
	})}
	admin := withUser(t.Context(), audienceAdmin)
	author := withUser(t.Context(), audienceAuthor)
	set := func(ctx context.Context, id string, a *pb.Access) error {
		_, err := c.SetGrant(ctx, connect.NewRequest(&pb.Grant{Access: a, Person: &pb.Person{Uuid: id, Name: "Подмена"}}))
		return err
	}
	grant := &pb.Access{FacultyCodes: []int32{1, 1}, DepartmentIds: []int32{1}}
	if err := set(author, audienceAuthor, grant); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("self grant: %v", err)
	}
	for _, a := range []*pb.Access{{Admin: true}, {Global: true, FacultyCodes: []int32{1}}, {DepartmentIds: []int32{-1}}, {FacultyCodes: []int32{100}}} {
		if err := set(admin, audienceAuthor, a); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("bad grant %v: %v", a, err)
		}
	}
	if err := set(admin, audienceStudent, grant); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("student sender: %v", err)
	}
	if err := set(admin, audienceAuthor, grant); err != nil {
		t.Fatal(err)
	}
	list, err := c.ListGrants(admin, connect.NewRequest(&pb.Empty{}))
	if err != nil || len(list.Msg.Items) != 1 || list.Msg.Items[0].Person.GetName() != "Иванова" || !slices.Equal(list.Msg.Items[0].Access.FacultyCodes, []int32{1}) {
		t.Fatalf("grant list %v: %v", list, err)
	}
	if _, err := c.ListGrants(author, connect.NewRequest(&pb.Empty{})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("list denied: %v", err)
	}
	search := func(ctx context.Context, q *pb.DirectoryQuery) *pb.Directory {
		res, err := c.SearchDirectory(ctx, connect.NewRequest(q))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	first := search(author, &pb.DirectoryQuery{IncludeFacets: true, Limit: 1})
	if !slices.Equal(first.DepartmentIds, []int32{1}) || len(first.Facets) != 1 || first.Facets[0].FacultyCode != 1 || len(first.People) != 1 || first.People[0].Detail != "группа 102" || first.NextOffset != 1 {
		t.Fatalf("scope leak or bad pagination: %v", first)
	}
	second := search(author, &pb.DirectoryQuery{Offset: first.NextOffset, Limit: 1})
	if len(second.People) != 1 || second.People[0].Uuid != audienceAuthor || second.NextOffset != 0 {
		t.Fatalf("unexpected second page: %v", second)
	}
	candidates := search(admin, &pb.DirectoryQuery{GrantCandidates: true})
	if len(candidates.People) != 1 || candidates.People[0].Uuid != audienceAuthor {
		t.Fatalf("unexpected candidates: %v", candidates)
	}
	if err := set(admin, audienceAuthor, &pb.Access{Global: true}); err != nil {
		t.Fatal(err)
	}
	access, err := c.access(author, audienceAuthor)
	if err != nil || !access.Global || access.Admin || len(access.FacultyCodes) != 0 {
		t.Fatalf("global access %v: %v", access, err)
	}
	if _, err := c.SearchDirectory(author, connect.NewRequest(&pb.DirectoryQuery{GrantCandidates: true})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("sender saw candidates: %v", err)
	}
	users.users[audienceAuthor].Status = mdmenum.UserStatus_USER_STATUS_INACTIVE
	if _, err := c.access(author, audienceAuthor); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("inactive sender: %v", err)
	}
	if err := set(admin, audienceAuthor, nil); err != nil {
		t.Fatal(err)
	}
	users.users[audienceAuthor].Status = mdmenum.UserStatus_USER_STATUS_ACTIVE
	if _, err := c.SearchDirectory(author, connect.NewRequest(&pb.DirectoryQuery{})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("revoked sender: %v", err)
	}
}

func TestAudienceSelectionAndRecheck(t *testing.T) {
	student := &mdm.UserDirectoryEntry{Uuid: audienceStudent, Students: []*mdm.UserDirectoryStudent{{FacultyCode: 1, Course: 1, Group: "102"}}}
	other := &mdm.UserDirectoryEntry{Uuid: audienceOther, Students: []*mdm.UserDirectoryStudent{{FacultyCode: 3, Course: 1, Group: "102"}}}
	c := &Center{directory: audienceDirectory(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		return &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind, Users: []*mdm.UserDirectoryEntry{student, other}}
	})}
	scope := &pb.Access{FacultyCodes: []int32{1}}
	for _, a := range []*pb.Audience{
		{Everyone: true}, {DepartmentIds: []int32{1}}, {UserUuids: []string{audienceOther}},
		{Students: []*pb.Facet{{FacultyCode: 3}}}, {UserUuids: []string{audienceStudent, audienceOther}},
	} {
		if _, err := c.recipients(t.Context(), scope, a); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("forbidden selection %v: %v", a, err)
		}
	}
	group := &pb.Facet{FacultyCode: 1, Course: 1, Group: "102"}
	mixed := &pb.Audience{Students: []*pb.Facet{{FacultyCode: 1}, group}, UserUuids: []string{audienceStudent, audienceStudent}}
	result, err := c.recipients(t.Context(), scope, mixed)
	if err != nil || len(result) != 1 || result[0].Uuid != audienceStudent {
		t.Fatalf("overlapping groups %v: %v", result, err)
	}
	scheduled := &pb.Audience{Students: []*pb.Facet{group}}
	student.Students[0].Group = "103"
	other.Students[0].FacultyCode = 1
	result, err = c.currentRecipients(t.Context(), scope, scheduled, []string{audienceStudent})
	if err != nil || len(result) != 0 {
		t.Fatalf("membership changed %v: %v", result, err)
	}
	student.Students[0].Status = mdmenum.UserStudentStatus_USER_STUDENT_STATUS_EXPELLED
	result, err = c.currentRecipients(t.Context(), scope, mixed, []string{audienceStudent})
	if err != nil || len(result) != 0 {
		t.Fatalf("no longer in scope %v: %v", result, err)
	}
}

func TestAudienceBatchAndEmail(t *testing.T) {
	var calls int
	c := &Center{directory: audienceDirectory(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		calls++
		page := new(mdm.UserDirectoryFetchResponse)
		for _, id := range q.UserUuids {
			page.Users = append(page.Users, &mdm.UserDirectoryEntry{Uuid: id})
		}
		return page
	})}
	ids := make([]string, 201)
	for i := range ids {
		ids[i] = fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
	}
	result, err := c.activeRecipients(t.Context(), append(ids, ids[0]))
	if err != nil || len(result) != 201 || calls != 2 {
		t.Fatalf("batch size %d, calls %d: %v", len(result), calls, err)
	}
	c.directory = nil
	if _, err := c.activeRecipients(t.Context(), ids); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("directory outage: %v", err)
	}
	u := &mdmentity.User{Uuid: audienceStudent, Email: "student@example.org", Status: mdmenum.UserStatus_USER_STATUS_ACTIVE}
	c.users = audienceUsers{users: map[string]*mdmentity.User{audienceStudent: u}}
	if got, err := c.email(t.Context(), audienceStudent); err != nil || got != u.Email {
		t.Fatalf("active address %q: %v", got, err)
	}
	u.Status = mdmenum.UserStatus_USER_STATUS_INACTIVE
	if got, err := c.email(t.Context(), audienceStudent); err != nil || got != "" {
		t.Fatalf("inactive address %q: %v", got, err)
	}
	u.Status = mdmenum.UserStatus_USER_STATUS_ACTIVE
	u.Email = "bad email"
	if got, err := c.email(t.Context(), audienceStudent); err != nil || got != "" {
		t.Fatalf("bad address %q: %v", got, err)
	}
}

func TestAudienceGrantLimitsScheduledDispatchAndNamedReport(t *testing.T) {
	users := audienceUsers{users: map[string]*mdmentity.User{
		audienceAdmin:  {Uuid: audienceAdmin, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_ADMIN}},
		audienceAuthor: {Uuid: audienceAuthor, LastName: "Иванов", Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_STAFF}},
	}}
	c := &Center{db: testDB(t), users: users, directory: audienceDirectory(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		return &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind, Users: []*mdm.UserDirectoryEntry{
			{Uuid: audienceStudent, FullName: "Студент", Students: []*mdm.UserDirectoryStudent{{FacultyCode: 1, Course: 1, Group: "102"}}},
		}}
	})}
	author := withUser(t.Context(), audienceAuthor)
	set := func(code int32) {
		_, err := c.SetGrant(withUser(t.Context(), audienceAdmin), connect.NewRequest(&pb.Grant{Person: &pb.Person{Uuid: audienceAuthor}, Access: &pb.Access{FacultyCodes: []int32{code}}}))
		if err != nil {
			t.Fatal(err)
		}
	}
	launch := func() *pb.CampaignKey {
		draft, err := c.SaveDraft(author, connect.NewRequest(&pb.Campaign{Content: &pb.Content{Title: "Перенос встречи", Body: "Встреча состоится завтра", Important: true, RequireAck: true}, Audience: &pb.Audience{Students: []*pb.Facet{{FacultyCode: 1}}}}))
		if err != nil {
			t.Fatal(err)
		}
		key := &pb.CampaignKey{Id: draft.Msg.Id, Version: draft.Msg.Version}
		preview, err := c.PreviewCampaign(author, connect.NewRequest(key))
		if err != nil {
			t.Fatal(err)
		}
		campaignLaunch(t, c, author, &pb.Launch{Id: key.Id, Version: key.Version, Token: preview.Msg.Token})
		return key
	}
	set(1)
	first := launch()
	campaignProcess(t, c, author, true)
	report, err := c.GetReport(author, connect.NewRequest(first))
	if err != nil || len(report.Msg.Acknowledgements) != 1 || report.Msg.Acknowledgements[0].Person.GetUuid() != audienceStudent {
		t.Fatalf("named report %v: %v", report, err)
	}
	second := launch()
	set(2)
	if _, err := c.GetReport(author, connect.NewRequest(first)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("revoked audience report: %v", err)
	}
	campaignProcess(t, c, author, true)
	var status string
	if err := c.db.Raw("SELECT status FROM campaigns WHERE id=?", second.Id).Scan(&status).Error; err != nil || status != "failed" {
		t.Fatalf("campaign after grant change %q: %v", status, err)
	}
	var delivered int64
	if err := c.db.Table("notifications").Count(&delivered).Error; err != nil || delivered != 1 {
		t.Fatalf("delivered after grant change %d: %v", delivered, err)
	}
}
