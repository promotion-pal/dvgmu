package deanery_test

import (
	"slices"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/service/v1"
	mdm "fesmu/contract/mdm/service"
)

func TestDirectoryUsesMDMCourseForMissingGroup(t *testing.T) {
	m, f := newModule()
	row := student(1, "Студент", "", "1024001", studying, true)
	row.Student.Course = 3
	f.students = []*mdm.StudentWithUser{row}
	res, err := m.DeaneryStudentFetch(as("meddean"), connect.NewRequest(&pb.DeaneryStudentFetchRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Msg.GetStudents(); len(got) != 1 || got[0].Course != 3 {
		t.Fatalf("MDM course missing: %v", got)
	}
}

func TestDeaneryUsesLatestEligibleEnrollmentWithinFaculty(t *testing.T) {
	m, f := newModule()
	f.students = []*mdm.StudentWithUser{
		student(1, "Студент", "10101", "1026001", studying, true),
		student(1, "Студент", "10202", "1025001", studying, true),
		student(1, "Студент", "10303", "1024001", expelled, true),
		student(1, "Студент", "20404", "2023001", studying, true),
	}
	f.students = append(f.students, student(2, "Другая запись", "10102", "1026002", studying, true))
	f.students[len(f.students)-1].Student.UserId = 7
	for i, entry := range f.students {
		entry.Student.Id = int64(i + 1)
	}
	for range 2 {
		res, err := m.DeaneryStudentFetch(as("meddean"), connect.NewRequest(&pb.DeaneryStudentFetchRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		if got := res.Msg.GetStudents(); len(got) != 1 || got[0].Group != "10202" || !got[0].CanIssue {
			t.Fatalf("unexpected enrollment: %v", got)
		}
		slices.Reverse(f.students)
	}
}
