package campus

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/modules/campus/identity"
	tu "dvgmu/api/internal/modules/campus/test/utils"
	e "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

type enrollmentDirectory struct {
	directoryStub
	rows []*mdm.StudentWithUser
	last *mdm.StudentFetchRequest
}

func (d enrollmentDirectory) StudentFetch(_ context.Context, req *connect.Request[mdm.StudentFetchRequest]) (*connect.Response[mdm.StudentFetchResponse], error) {
	if d.last != nil {
		d.last.UserId = req.Msg.UserId
		d.last.RecordBook = req.Msg.RecordBook
	}
	return connect.NewResponse(&mdm.StudentFetchResponse{Students: d.rows}), nil
}

func TestCampusStudentEnrollments(t *testing.T) {
	owner := &e.User{Id: 42, Uuid: "student"}
	ctx := auth.WithUser(context.Background(), &auth.User{UUID: owner.Uuid})
	ctx = identity.With(ctx, &mdm.UserFetchByUUIDResponse{User: owner})
	last := &mdm.StudentFetchRequest{UserId: -1}
	d := enrollmentDirectory{last: last, rows: []*mdm.StudentWithUser{
		{User: owner, Student: &e.Student{Id: 1, UserId: 42, Group: "11301", RecordBook: "1124001", Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}},
		{User: owner, Student: &e.Student{Id: 2, UserId: 42, Group: " 55401 ", RecordBook: " 5523001 ", Status: en.UserStudentStatus_USER_STUDENT_STATUS_RESTORED}},
		{User: owner, Student: &e.Student{Id: 3, UserId: 42, Group: "20301", RecordBook: "2024001", Status: en.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED}},
		{User: &e.User{Id: 7, Uuid: "other"}, Student: &e.Student{Id: 4, UserId: 7, RecordBook: "1024002", Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}},
		{User: owner, Student: &e.Student{Id: 5, UserId: 7, RecordBook: "1024003", Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}},
		{User: &e.User{Id: 42, Uuid: "other"}, Student: &e.Student{Id: 6, UserId: 42, RecordBook: "1024004", Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}},
	}}
	m := &Module{mdm: &d}
	profiles, err := m.MDMStudentProfiles(ctx, 42)
	if last.GetUserId() != owner.Id || last.GetRecordBook() != "" {
		t.Fatalf("personal directory query: %v", last)
	}
	if err != nil || len(profiles) != 2 || profiles[0].RecordBook != "5523001" || profiles[1].RecordBook != "1124001" {
		t.Fatalf("active enrollments: %v, %v", profiles, err)
	}
	for _, profile := range profiles {
		got, err := m.MDMStudentProfileByRecordBook(ctx, profile.RecordBook)
		if last.GetUserId() != owner.Id || last.GetRecordBook() != profile.RecordBook {
			t.Fatalf("personal book query: %v", last)
		}
		if err != nil || got != profile || got.Faculty == "" || got.FacultyCode != 11 && got.FacultyCode != 55 {
			t.Errorf("book %s: %v, %v", profile.RecordBook, got, err)
		}
	}
	if _, err := m.MDMStudentProfiles(ctx, 7); !errors.Is(err, tu.ErrPermissionDenied) {
		t.Errorf("foreign user: %v", err)
	}
	for _, book := range []string{"", "2024001", "1024002", "1024003", "1024004"} {
		if _, err := m.MDMStudentProfileByRecordBook(ctx, book); !errors.Is(err, tu.ErrStudentProfileRequired) {
			t.Errorf("unexpected access to book %q: %v", book, err)
		}
	}
	found, err := m.MDMStudentsByRecordBook(ctx, " 1124001 ")
	if err != nil || len(found) != 1 || found[0].Id != 1 || last.GetUserId() != 0 || last.GetRecordBook() != "1124001" {
		t.Fatalf("dormitory book query: %v, %v, %v", last, found, err)
	}
	d.rows = append(d.rows, d.rows[0])
	if found, err := m.MDMStudentsByRecordBook(ctx, "1124001"); err != nil || len(found) != 0 {
		t.Fatalf("ambiguous dormitory enrollment: %v, %v", found, err)
	}
	if _, err := m.MDMStudentProfileByRecordBook(ctx, "1124001"); !errors.Is(err, tu.ErrStudentProfileRequired) {
		t.Errorf("ambiguous enrollment: %v", err)
	}
}

func TestCampusRosterDeduplicatesWithinSelection(t *testing.T) {
	ctx := auth.WithUser(context.Background(), &auth.User{UUID: "teacher", Permissions: []string{"test.current_manage"}})
	u := &e.User{Id: 7}
	last := &mdm.StudentFetchRequest{UserId: -1}
	m := &Module{mdm: enrollmentDirectory{last: last, rows: []*mdm.StudentWithUser{
		{User: u, Student: &e.Student{Id: 1, UserId: 7, Group: "11301", RecordBook: "1124001", Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}},
		{User: u, Student: &e.Student{Id: 2, UserId: 7, Group: "11302", RecordBook: "1124002", Status: en.UserStudentStatus_USER_STUDENT_STATUS_RESTORED}},
	}}}
	for group, book := range map[string]string{"": "1124002", "11301": "1124001", "11302": "1124002"} {
		var groups []string
		if group != "" {
			groups = []string{group}
		}
		rows, err := m.MDMStudentGroupMembersList(ctx, 8, 11, 3, groups, "current")
		if last.UserId != 0 || last.RecordBook != "" {
			t.Fatalf("general roster query: %v", last)
		}
		if err != nil || len(rows) != 1 || rows[0].RecordBook != book {
			t.Errorf("group %q: %v, %v", group, rows, err)
		}
		target, err := m.MDMTargetStudent(ctx, book)
		if last.GetUserId() != 0 || last.GetRecordBook() != book {
			t.Fatalf("target book query: %v", last)
		}
		if err != nil || target.RecordBook != book || target.UserID != u.Id {
			t.Errorf("lookup %q: %v, %v", book, target, err)
		}
	}
}
