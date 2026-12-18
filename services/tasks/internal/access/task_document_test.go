package access

import (
	"context"
	"log/slog"
	"maps"
	"testing"

	"connectrpc.com/connect"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type documentMDM struct {
	serviceconnect.UserServiceClient
	serviceconnect.UserDirectoryServiceClient
	t              *testing.T
	user           *mdmentity.User
	students       []*mdm.StudentWithUser
	employees      []*mdm.UserDirectoryEntry
	studentFetches int
}

func (m *documentMDM) UserFetchByUUID(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	if req.Msg.Uuid != "owner" {
		m.t.Fatal("wrong user")
	}
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: m.user}), nil
}

func (m *documentMDM) StudentFetch(_ context.Context, req *connect.Request[mdm.StudentFetchRequest]) (*connect.Response[mdm.StudentFetchResponse], error) {
	if req.Msg.UserId != 42 {
		m.t.Fatal("missing or wrong student filter")
	}
	m.studentFetches++
	return connect.NewResponse(&mdm.StudentFetchResponse{Students: m.students}), nil
}

func (m *documentMDM) UserDirectoryFetch(_ context.Context, req *connect.Request[mdm.UserDirectoryFetchRequest]) (*connect.Response[mdm.UserDirectoryFetchResponse], error) {
	if len(req.Msg.UserUuids) != 1 || req.Msg.UserUuids[0] != "owner" || req.Msg.ProfileKind != "employee" || req.Msg.Limit != 1 {
		m.t.Fatal("wrong employee filter")
	}
	return connect.NewResponse(&mdm.UserDirectoryFetchResponse{Users: m.employees}), nil
}

func documentResolver(t *testing.T) (*ApplicantResolver, *documentMDM) {
	m := &documentMDM{t: t, user: &mdmentity.User{Uuid: "owner", Id: 42, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE,
		LastName: "Ким", FirstName: "Иван", Patronymic: proto.String("Львович"), Birthday: timestamppb.Now(), Email: "not-for-print", PermissionIds: []int64{5},
	}}
	return NewApplicantResolver(nil, m, m, slog.Default()), m
}

func TestDocumentProfile(t *testing.T) {
	r, m := documentResolver(t)
	expected := &mdmentity.UserFull{User: &mdmentity.User{LastName: "Ким", FirstName: "Иван", Patronymic: proto.String("Львович"), Birthday: m.user.Birthday}}
	check := func(needStudent bool) {
		t.Helper()
		got, err := r.DocumentProfile(t.Context(), "owner", needStudent)
		if err != nil || !proto.Equal(expected, got) {
			t.Fatalf("unexpected projection: %v %v", got, err)
		}
	}
	check(false)
	m.user.Id = 0
	check(true)
	if m.studentFetches != 0 {
		t.Fatal("loaded students without a reason or user ID")
	}
	m.user.Id = 42
	check(true)
	current := &mdm.StudentWithUser{User: m.user, Student: &mdmentity.Student{Id: 11, UserId: 42, Group: "101", RecordBook: "1023001", AdmissionYear: 2023, NeedsDormitory: true, Status: mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}}
	past := proto.Clone(current).(*mdm.StudentWithUser)
	past.Student.Status = mdmenum.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED
	m.students = []*mdm.StudentWithUser{past, current}
	expected.Student = &mdmentity.Student{Group: "101", RecordBook: "1023001", AdmissionYear: 2023}
	check(true)
	expected.Student = nil
	past.Student.Status = mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED
	check(true)
	m.students = []*mdm.StudentWithUser{past}
	past.Student.UserId = 43
	if got, err := r.DocumentProfile(t.Context(), "owner", true); err == nil || got != nil {
		t.Fatal("accepted wrong student owner")
	}
	past.Student.UserId = 42
	past.User.Uuid = "other"
	if got, err := r.DocumentProfile(t.Context(), "owner", true); err == nil || got != nil {
		t.Fatal("accepted wrong user UUID")
	}
}

func TestDocumentEmployee(t *testing.T) {
	r, m := documentResolver(t)
	entry := &mdm.UserDirectoryEntry{Uuid: "owner", Employees: []*mdm.UserDirectoryEmployee{{Position: "Декан"}, {Position: " Декан "}}}
	m.employees = []*mdm.UserDirectoryEntry{entry}
	want := map[string]string{"employee.full_name": "Ким Иван Львович", "employee.last_name": "Ким", "employee.first_name": "Иван", "employee.patronymic": "Львович", "employee.position": "Декан"}
	got, err := r.DocumentEmployee(t.Context(), "owner")
	if err != nil || !maps.Equal(want, got) {
		t.Fatalf("unexpected employee: %v %v", got, err)
	}
	entry.Uuid = "other"
	if got, err := r.DocumentEmployee(t.Context(), "owner"); err == nil || got != nil {
		t.Fatal("accepted wrong employee")
	}
}
