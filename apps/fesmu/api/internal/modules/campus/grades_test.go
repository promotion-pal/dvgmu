package campus

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/modules/campus/identity"
	p "fesmu/contract/fesmu/campus/portal"
	e "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

type gradeDirectory struct{ directoryStub }

func (gradeDirectory) StudentFetch(context.Context, *connect.Request[mdm.StudentFetchRequest]) (*connect.Response[mdm.StudentFetchResponse], error) {
	rows := &mdm.StudentFetchResponse{}
	for _, id := range []int64{10, 11, 40, 55, 56, 57, 60, 62, 64, 71} {
		rows.Students = append(rows.Students, &mdm.StudentWithUser{
			User: &e.User{Id: id}, Student: &e.Student{Id: id, UserId: id, Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, RecordBook: fmt.Sprintf("%d26001", id)},
		})
	}
	rows.Students = append(rows.Students, &mdm.StudentWithUser{
		User: &e.User{Id: 99}, Student: &e.Student{Id: 99, UserId: 99, Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, RecordBook: "11260X9"},
	})
	return connect.NewResponse(rows), nil
}

func TestGradeRosterByProgram(t *testing.T) {
	m := &Module{mdm: gradeDirectory{}}
	for department, want := range map[en.UserEmployeeDepartment][]int32{
		en.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_MEDIKO_FARMATSEVTICHESKII_KOLLEDZH:         {60, 62, 64},
		en.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_MEDIKO_FARMATSEVTICHESKIY_KOLLEDZH:         {60, 62, 64},
		en.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_FAKULTETA_FARMATSII_I_BIOMEDITSINY: {11, 40},
		en.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_MEDIKO_GUMANITARNOGO_FAKULTETA:     {55, 56, 57, 71},
		en.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA:               {10},
	} {
		ctx := auth.WithUser(t.Context(), &auth.User{UUID: "known", Permissions: []string{"deanery.fetch"}})
		ctx = identity.With(ctx, &mdm.UserFetchByUUIDResponse{Departments: []en.UserEmployeeDepartment{department}})
		profiles, err := m.roster(ctx, &p.StudentsRequest{})
		if err != nil {
			t.Fatal(err)
		}
		var got []int32
		for _, profile := range profiles {
			got = append(got, int32(profile.Student.FacultyCode))
		}
		slices.Sort(got)
		if !slices.Equal(got, want) {
			t.Errorf("department %d got %v, want %v", department, got, want)
		}
	}
}

func TestLessonRejectsOne(t *testing.T) {
	ctx := auth.WithUser(t.Context(), &auth.User{UUID: "known", Roles: []string{auth.RoleAdmin}})
	_, err := (&Module{}).LessonAdd(ctx, connect.NewRequest(&p.LessonRequest{Lesson: &e.StudentEducationRecord{
		Subject: "Дисциплина", Teacher: "Преподаватель", Semester: "1", LessonDate: timestamppb.Now(), Attendance: en.UserStudentAttendanceStatus_USER_STUDENT_ATTENDANCE_STATUS_PRESENT, Grade: 1,
	}}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("grade 1: %v", err)
	}
}

func TestGradesFollowEnrollmentAndDepartment(t *testing.T) {
	owner := &e.User{Id: 42}
	m := &Module{db: campusTestDB(t), mdm: enrollmentDirectory{rows: []*mdm.StudentWithUser{
		{User: owner, Student: &e.Student{Id: 7, UserId: 42, RecordBook: "1126001", Status: en.UserStudentStatus_USER_STUDENT_STATUS_RESTORED}},
		{User: owner, Student: &e.Student{Id: 8, UserId: 42, RecordBook: "1026001", Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}},
	}}}
	admin := auth.WithUser(t.Context(), &auth.User{UUID: "admin", Roles: []string{auth.RoleAdmin}})
	admin = identity.With(admin, &mdm.UserFetchByUUIDResponse{User: &e.User{Id: 10, Uuid: "admin"}})
	lesson := connect.NewRequest(&p.LessonRequest{StudentId: 7, Lesson: &e.StudentEducationRecord{
		Subject: "Физиология", Teacher: "Преподаватель", Semester: "1", LessonDate: timestamppb.Now(), Attendance: en.UserStudentAttendanceStatus_USER_STUDENT_ATTENDANCE_STATUS_PRESENT, Grade: 5,
	}})
	if _, err := m.LessonAdd(admin, lesson); err != nil {
		t.Fatal(err)
	}
	for department, want := range map[en.UserEmployeeDepartment]int64{
		en.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_FAKULTETA_FARMATSII_I_BIOMEDITSINY: 7,
		en.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA:               8,
	} {
		dean := auth.WithUser(t.Context(), &auth.User{UUID: "dean", Permissions: []string{"deanery.post"}})
		dean = identity.With(dean, &mdm.UserFetchByUUIDResponse{User: &e.User{Id: 11, Uuid: "dean"}, Departments: []en.UserEmployeeDepartment{department}})
		if _, err := m.LessonAdd(dean, lesson); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("non-admin edited grades: %v", err)
		}
		res, err := m.Grades(dean, connect.NewRequest(&p.StudentsRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		if len(res.Msg.Students) != 1 || res.Msg.Students[0].Student.Id != want {
			t.Fatalf("unexpected enrollment: %v", res.Msg)
		}
		records := res.Msg.Students[0].Student.Education
		if want == 7 && (len(records) != 1 || records[0].Grade != 5) || want == 8 && len(records) != 0 {
			t.Fatalf("wrong enrollment for grade: %v", records)
		}
	}
}
