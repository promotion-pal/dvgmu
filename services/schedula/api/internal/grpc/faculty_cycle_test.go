package grpc_test

import (
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	pb "fesmu/contract/schedula/entity"
	rpc "fesmu/contract/schedula/service"
)

func TestFacultyCycleFromCourseByYear(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	admin := client.as("admin")
	years := []*pb.Term{
		{Id: "first", Name: "2027/28", DateFrom: "2027-09-01", DateTo: "2028-08-31", AcademicYear: 2027},
		{Id: "second", Name: "2028/29", DateFrom: "2028-09-01", DateTo: "2029-08-31", AcademicYear: 2028},
	}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Terms: years}}, admin)); err != nil {
		t.Fatal(err)
	}
	save := func(term string, faculty *rpc.Faculty, code connect.Code) *rpc.Faculty {
		t.Helper()
		out, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{TermId: term, Faculty: faculty}, admin))
		if code != 0 {
			if connect.CodeOf(err) != code {
				t.Fatalf("save %v for %q: got %v, want %v", faculty, term, err, code)
			}
			return nil
		}
		if err != nil {
			t.Fatal(err)
		}
		return out.Msg.Faculty
	}
	check := func(term string, medicine, pediatrics int32) {
		t.Helper()
		out, err := client.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: term}, admin))
		if err != nil {
			t.Fatal(err)
		}
		got := make(map[string]int32)
		for _, faculty := range out.Msg.Faculties {
			got[faculty.Id] = faculty.CycleFromCourse
		}
		if len(out.Msg.Faculties) != 2 || got["medicine"] != medicine || got["pediatrics"] != pediatrics {
			t.Fatalf("thresholds for %q: got %v, want medicine=%d pediatrics=%d", term, got, medicine, pediatrics)
		}
	}

	faculty := save("", &rpc.Faculty{Id: "medicine", Name: "Лечебное дело"}, 0)
	if faculty.GetCycleFromCourse() != 4 {
		t.Fatalf("default threshold: %v", faculty)
	}
	save("first", &rpc.Faculty{Id: "pediatrics", Name: "Педиатрия", CycleFromCourse: 6}, 0)
	check("first", 4, 6)
	check("second", 4, 4)

	for _, course := range []int32{-1, 0, 7} {
		faculty.CycleFromCourse = course
		save("first", faculty, connect.CodeInvalidArgument)
	}
	faculty.CycleFromCourse = 1
	for _, term := range []string{"term", "missing"} {
		save(term, faculty, connect.CodeInvalidArgument)
	}
	for _, user := range []string{"scheduler", "catalog-editor"} {
		_, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{TermId: "first", Faculty: faculty}, client.as(user)))
		if connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("save as %s: %v", user, err)
		}
	}
	updated := save("first", faculty, 0)
	if updated.GetCycleFromCourse() != 1 || updated.Revision != faculty.Revision+1 || !proto.Equal(updated, save("first", faculty, 0)) {
		t.Fatalf("update or retry: %v", updated)
	}
	faculty.CycleFromCourse = 2
	save("first", faculty, connect.CodeFailedPrecondition)
	check("first", 1, 6)
	check("second", 4, 4)

	updated.CycleFromCourse = 5
	latest := save("second", updated, 0)
	save("", &rpc.Faculty{Id: latest.Id, Name: "Лечебный факультет", Revision: latest.Revision}, 0)
	check("first", 1, 6)
	check("second", 5, 4)
}
