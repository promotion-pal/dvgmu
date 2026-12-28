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

	t              *testing.T
	user           *mdmentity.User
	students       []*mdmentity.Student
	employees      []*mdm.EmployeeDirectoryEntry
	studentFetches int
	employee       *mdmentity.Employee
	departments    []*mdmentity.EmployeeDepartment
}

func (m *documentMDM) UserFetchByUUID(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	if req.Msg.Uuid != "owner" {
		m.t.Fatal("wrong user")
	}
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: m.user}), nil
}

func (m *documentMDM) StudentFetchByUserID(_ context.Context, req *connect.Request[mdm.StudentFetchByUserIDRequest]) (*connect.Response[mdm.StudentFetchByUserIDResponse], error) {
	if req.Msg.UserId != 42 {
		m.t.Fatal("missing or wrong student filter")
	}
	m.studentFetches++
	return connect.NewResponse(&mdm.StudentFetchByUserIDResponse{Students: m.students}), nil
}

func (m *documentMDM) EmployeeDirectoryFetch(_ context.Context, req *connect.Request[mdm.EmployeeDirectoryFetchRequest]) (*connect.Response[mdm.EmployeeDirectoryFetchResponse], error) {
	if req.Msg.UserUuid != "owner" || req.Msg.Limit != 1 {
		m.t.Fatal("wrong employee filter")
	}
	return connect.NewResponse(&mdm.EmployeeDirectoryFetchResponse{Employees: m.employees}), nil
}

func documentResolver(t *testing.T) (*ApplicantResolver, *documentMDM) {
	m := &documentMDM{t: t, user: &mdmentity.User{Uuid: "owner", Id: 42, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE,
		LastName: "Ким", FirstName: "Иван", Patronymic: proto.String("Львович"), Birthday: timestamppb.Now(), Email: "not-for-print",
	}}
	return NewApplicantResolver("", m, slog.Default()), m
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
	current := &mdmentity.Student{Id: 11, UserId: 42, Group: "101", RecordBook: "1023001", AdmissionYear: 2023, Status: mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}
	past := proto.Clone(current).(*mdmentity.Student)
	past.Status = mdmenum.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED
	m.students = []*mdmentity.Student{past, current}
	expected.Student = &mdmentity.Student{Group: "101", RecordBook: "1023001", AdmissionYear: 2023}
	check(true)
	expected.Student = nil
	past.Status = mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED
	check(true)
	m.students = []*mdmentity.Student{past}
	past.UserId = 43
	if got, err := r.DocumentProfile(t.Context(), "owner", true); err == nil || got != nil {
		t.Fatal("accepted wrong student owner")
	}
	past.UserId = 42
	m.user.Uuid = "other"
	if got, err := r.DocumentProfile(t.Context(), "owner", true); err == nil || got != nil {
		t.Fatal("accepted wrong user UUID")
	}
}

func (m *documentMDM) EmployeeFetchByUserID(_ context.Context, req *connect.Request[mdm.EmployeeFetchByUserIDRequest]) (*connect.Response[mdm.EmployeeFetchByUserIDResponse], error) {
	if req.Msg.UserId != 42 {
		m.t.Fatal("wrong employee filter")
	}
	return connect.NewResponse(&mdm.EmployeeFetchByUserIDResponse{Employee: m.employee}), nil
}

func (m *documentMDM) EmployeeOrganizationFetch(_ context.Context, _ *connect.Request[mdm.EmployeeOrganizationFetchRequest]) (*connect.Response[mdm.EmployeeOrganizationFetchResponse], error) {
	return connect.NewResponse(&mdm.EmployeeOrganizationFetchResponse{Departments: m.departments}), nil
}

func TestDocumentEmployee(t *testing.T) {
	r, m := documentResolver(t)
	m.employee = &mdmentity.Employee{UserId: 42, Appointments: []*mdmentity.EmployeeAppointment{{PositionId: 10}, {PositionId: 10}}}
	m.departments = []*mdmentity.EmployeeDepartment{{Sectors: []*mdmentity.EmployeeSector{{Positions: []*mdmentity.EmployeePosition{{Id: 10, Name: "Декан"}, {Id: 11, Name: "Не назначенная должность"}}}}}}
	want := map[string]string{"employee.position": "Декан", "employee.full_name": "Ким Иван Львович", "employee.last_name": "Ким", "employee.first_name": "Иван", "employee.patronymic": "Львович"}
	got, err := r.DocumentEmployee(t.Context(), "owner")
	if err != nil || !maps.Equal(want, got) {
		t.Fatalf("unexpected employee: %v %v", got, err)
	}

	m.departments = nil
	if got, err := r.DocumentEmployee(t.Context(), "owner"); err == nil || got != nil {
		t.Fatal("accepted an appointment with no matching position")
	}

	m.user.Uuid = "other"
	if got, err := r.DocumentEmployee(t.Context(), "owner"); err == nil || got != nil {
		t.Fatal("accepted wrong employee")
	}
}
