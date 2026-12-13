package grpc_test

import (
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestCoursePlanDisciplinesFetch(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	admin, reader := f.as("admin"), f.as("plan-reader")
	term := baseTestCatalog().Terms[0]
	faculty := &rpc.Faculty{Id: "faculty-ped", Name: "Педагогический факультет"}
	if _, err := f.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: faculty}, admin)); err != nil {
		t.Fatal(err)
	}
	year := &pb.Term{Id: "year", Name: "2027/28", DateFrom: "2027-09-01", DateTo: "2028-08-31", AcademicYear: 2027}
	hygiene := &pb.Subject{Id: "hygiene", Name: "Гигиена", DepartmentId: int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)}
	if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Terms: []*pb.Term{year}, Subjects: []*pb.Subject{hygiene},
	}}, admin)); err != nil {
		t.Fatal(err)
	}
	plan := func(id, period, from, to string, semester int32, groups ...string) *rpc.CoursePlan {
		return &rpc.CoursePlan{
			Id: id, TermId: period, FacultyId: faculty.Id, Course: 3, Semester: semester, Groups: groups,
			DateFrom: from, DateTo: to, Calendar: []*rpc.CoursePeriod{{Type: scheduleenum.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: from, DateTo: to}},
			Disciplines: []*rpc.CourseDiscipline{
				{Id: "lecture", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, PlannedHours: 36, HoursPerClass: 2},
				{Id: "class", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 24, HoursPerClass: 2, Subgroup: "1"},
				{Id: "other", SubjectId: hygiene.Id, DepartmentId: hygiene.DepartmentId, Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 8, HoursPerClass: 2},
			},
		}
	}
	p := plan("autumn", term.Id, term.DateFrom, term.DateTo, 0, "ПЕД-301")
	saved, err := f.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: p}, admin))
	if err != nil {
		t.Fatal(err)
	}
	first := plan("first", year.Id, year.DateFrom, "2028-01-31", 1, "ПЕД-302")
	second := plan("second", year.Id, "2028-02-01", year.DateTo, 2)
	second.Disciplines = second.Disciplines[:1]
	if _, err := f.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: first, SecondPlan: second}, admin)); err != nil {
		t.Fatal(err)
	}
	options, err := f.CoursePlanOptionsFetch(ctx, signed(&rpc.CoursePlanOptionsFetchRequest{}, reader))
	if err != nil || len(options.Msg.Options) != 3 || options.Msg.Options[0].Semester != 1 || options.Msg.Options[1].Semester != 2 ||
		!proto.Equal(options.Msg.Options[2], &rpc.CoursePlanOption{TermId: term.Id, TermName: term.Name, FacultyId: faculty.Id, FacultyName: faculty.Name, Course: 3}) {
		t.Fatalf("plan options: %v, %v", options, err)
	}
	req := &rpc.CoursePlanDisciplinesFetchRequest{TermId: term.Id, FacultyId: faculty.Id, Course: 3}
	check := func(want *rpc.CoursePlanDisciplinesFetchResponse) {
		t.Helper()
		out, err := f.CoursePlanDisciplinesFetch(ctx, signed(req, reader))
		if err != nil || !proto.Equal(out.Msg, want) {
			t.Fatalf("read %v: got %v, %v, want %v", req, out, err, want)
		}
	}
	want := &rpc.CoursePlanDisciplinesFetchResponse{
		TermId: term.Id, FacultyId: faculty.Id, FacultyName: faculty.Name, Course: 3, PlanId: p.Id, Groups: p.Groups,
		Disciplines: []*rpc.CoursePlanDiscipline{
			{Id: "lecture", SubjectId: "subject", SubjectName: "Внутренние болезни", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, PlannedHours: 36, HoursPerClass: 2},
			{Id: "class", SubjectId: "subject", SubjectName: "Внутренние болезни", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 24, HoursPerClass: 2, Subgroup: "1"},
			{Id: "other", SubjectId: hygiene.Id, SubjectName: hygiene.Name, DepartmentId: hygiene.DepartmentId, Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 8, HoursPerClass: 2},
		},
	}
	check(want)
	req.DepartmentId = plannerDepartment
	want.Disciplines = want.Disciplines[:2]
	check(want)
	req.TermId, req.DepartmentId = year.Id, 0
	if _, err := f.CoursePlanDisciplinesFetch(ctx, signed(req, reader)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ambiguous semester: %v", err)
	}
	req.Semester = 1
	want.TermId, want.Semester, want.PlanId, want.Groups = year.Id, 1, first.Id, first.Groups
	req.DepartmentId = plannerDepartment
	check(want)
	req.DepartmentId = 0
	req.Semester = 2
	want.TermId, want.Semester, want.PlanId, want.Groups = year.Id, 2, second.Id, nil
	want.Disciplines = want.Disciplines[:1]
	check(want)
	req.DepartmentId, want.Disciplines = hygiene.DepartmentId, nil
	check(want)

	remove := &rpc.CoursePlanDeleteRequest{PlanId: p.Id, Revision: saved.Msg.Plan.Revision}
	if _, err := f.CoursePlanDelete(ctx, signed(remove, reader)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("reader can delete a plan: %v", err)
	}
	if _, err := f.CoursePlanDelete(ctx, signed(remove, admin)); err != nil {
		t.Fatal(err)
	}
	req.TermId, req.Semester, req.DepartmentId = term.Id, 0, 0
	if _, err := f.CoursePlanDisciplinesFetch(ctx, signed(req, reader)); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("deleted plan: %v", err)
	}
	options, err = f.CoursePlanOptionsFetch(ctx, signed(&rpc.CoursePlanOptionsFetchRequest{TermId: term.Id}, reader))
	if err != nil || len(options.Msg.Options) != 0 {
		t.Fatalf("deleted option: %v, %v", options, err)
	}
}

func TestCoursePlanIntegrationAccess(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	for _, user := range []string{"student", "teacher", "catalog-editor", "tester", "staff"} {
		_, options := f.CoursePlanOptionsFetch(ctx, signed(&rpc.CoursePlanOptionsFetchRequest{}, f.as(user)))
		_, details := f.CoursePlanDisciplinesFetch(ctx, signed(&rpc.CoursePlanDisciplinesFetchRequest{}, f.as(user)))
		if connect.CodeOf(options) != connect.CodePermissionDenied || connect.CodeOf(details) != connect.CodePermissionDenied {
			t.Errorf("%s: %v, %v", user, options, details)
		}
	}
	if _, err := f.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: "term"}, f.as("plan-reader"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("reader can access full plans: %v", err)
	}
	if _, err := f.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{}, f.as("plan-reader"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("reader can edit the workload: %v", err)
	}
	for _, req := range []*rpc.CoursePlanDisciplinesFetchRequest{
		{FacultyId: "f", Course: 3}, {TermId: "term", Course: 3}, {TermId: "term", FacultyId: "f"},
		{TermId: "term", FacultyId: "f", Course: 7}, {TermId: "term", FacultyId: "f", Course: 3, Semester: 3},
		{TermId: "term", FacultyId: "f", Course: 3, DepartmentId: -1},
	} {
		if _, err := f.CoursePlanDisciplinesFetch(ctx, signed(req, f.as("scheduler"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("invalid request %v: %v", req, err)
		}
	}
}
