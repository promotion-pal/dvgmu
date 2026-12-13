package grpc_test

import (
	"context"
	"crypto/rand"
	"dvgmu/schedula/internal/grpc"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	"fesmu/contract/schedula/service/serviceconnect"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestCoursePlanPlacement(t *testing.T) {
	store := storage.New(testDatabase(t)(t))
	ctx := t.Context()
	svc := service.New(store, time.UTC, func(context.Context) ([]service.Group, error) {
		return []service.Group{{Code: "401", Course: 4, Count: 12}, {Code: "417", Course: 4, Count: 16}}, nil
	})
	const start, end = "2026-12-01", "2026-12-20"
	const classes = scheduleenum.PeriodType_PERIOD_TYPE_CLASSES
	const holidays = scheduleenum.PeriodType_PERIOD_TYPE_HOLIDAYS
	site := &pb.Site{Id: "site", Name: "Корпус", Address: "Адрес"}
	err := svc.SaveCatalog(ctx, &pb.Catalog{Terms: []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: start, DateTo: end}}, Subjects: []*pb.Subject{{Id: "anatomy", Name: "Анатомия"}, {Id: "chem", Name: "Химия"}, {Id: "simulation", Name: "Учебная симуляция"}}, Sites: []*pb.Site{site}, Rooms: []*pb.Room{{Id: "room", Name: "101", Site: site, Capacity: 40, OpensAt: 480, ClosesAt: 1140}}})
	if err != nil {
		t.Fatal(err)
	}
	faculty, err := svc.SaveFaculty(ctx, &rpc.Faculty{Id: "medicine", Name: "Лечебное дело"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := svc.SaveFaculty(ctx, &rpc.Faculty{Id: "pediatrics", Name: "Педиатрия"})
	if err != nil {
		t.Fatal(err)
	}
	input := &rpc.CoursePlan{Id: "plan", TermId: "term", FacultyId: faculty.Id, Course: 4, DateFrom: start, DateTo: end, Groups: []string{"417", "401"},
		Disciplines: []*rpc.CourseDiscipline{
			{Id: "a", SubjectId: "anatomy", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 8, HoursPerClass: 2},
			{Id: "b", SubjectId: "chem", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, PlannedHours: 4, HoursPerClass: 1}},
		Calendar: []*rpc.CoursePeriod{{Type: classes, DateFrom: start, DateTo: "2026-12-10"}, {Type: holidays, DateFrom: "2026-12-11", DateTo: end}}}
	legacy := &pb.AcademicPeriod{Id: "legacy-classes", TermId: "term", Audience: &pb.Audience{Group: "401", Course: 4}, Type: classes, DateFrom: start, DateTo: "2026-12-10"}
	if err := svc.SaveCatalog(ctx, &pb.Catalog{Periods: []*pb.AcademicPeriod{legacy}}); err != nil {
		t.Fatal(err)
	}
	unassigned := proto.CloneOf(input)
	unassigned.Disciplines[0].DepartmentId = 0
	if _, err := svc.SaveCoursePlan(ctx, unassigned); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("saved a discipline without a department: %v", err)
	}
	plan, err := svc.SaveCoursePlan(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	retry, err := svc.SaveCoursePlan(ctx, input)
	if err != nil || !proto.Equal(plan, retry) {
		t.Fatalf("retry %v %v", retry, err)
	}
	wrong := proto.CloneOf(input)
	wrong.Id, wrong.FacultyId = "second", second.Id
	if _, err := svc.SaveCoursePlan(ctx, wrong); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("duplicate group %v", err)
	}
	wrong.Groups = []string{"504"}
	if _, err := svc.SaveCoursePlan(ctx, wrong); err != nil {
		t.Fatal(err)
	}
	custom, err := svc.SaveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "simulation", Type: scheduleenum.EventType_EVENT_TYPE_CLASS, DepartmentId: plannerDepartment,
		Audiences: []*pb.Audience{{Group: "417", Course: 4}}, PlannedHours: 2, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	lookup := func() map[[2]string]*rpc.WorkloadItem {
		t.Helper()
		rows, err := svc.Workload(ctx, &rpc.WorkloadFetchRequest{TermId: "term"})
		if err != nil {
			t.Fatal(err)
		}
		items := make(map[[2]string]*rpc.WorkloadItem)
		for _, row := range rows {
			key := [2]string{row.Audiences[0].Group, row.SubjectId}
			if items[key] != nil {
				t.Fatalf("duplicate workload %v", key)
			}
			items[key] = row
		}
		return items
	}
	all := lookup()
	item := all[[2]string{"401", "anatomy"}]
	if len(all) != 7 || item.GetCoursePlanId() != plan.Id || item.GetFacultyName() != faculty.Name || item.PlannedHours != 8 || item.DateFrom != start || item.Audiences[0].Course != 4 {
		t.Fatalf("inherited items %v", all)
	}
	if !proto.Equal(all[[2]string{"417", "simulation"}], custom) || custom.CoursePlanId != "" {
		t.Fatalf("group-specific workload was not independent of curriculum: %v", all)
	}
	if _, err := svc.SaveWorkload(ctx, item); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("direct workload edit %v", err)
	}
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: "2026-12-11"}
	const slot = 510
	grid, err := svc.WorkloadGrid(ctx, &rpc.WorkloadGridFetchRequest{Day: day, RoomId: "room", StartMinute: slot})
	if err != nil || !slices.ContainsFunc(grid.GetDates(), func(day *rpc.WorkloadDate) bool {
		return day.Date == "2026-12-11" && strings.Contains(strings.Join(day.Blockers, " "), "каникулы")
	}) {
		t.Fatalf("holiday grid %v %v", grid, err)
	}
	req := &rpc.WorkloadPlaceRequest{Day: day, RoomId: "room", StartMinute: slot, RequestId: "550e8400-e29b-41d4-a716-446655440000"}
	if _, err := svc.PlaceWorkload(ctx, req, service.Actor{ID: "editor"}); err == nil {
		t.Fatal("placed during holidays")
	}
	day.Date = "2026-12-02"
	events, err := svc.PlaceWorkload(ctx, req, service.Actor{ID: "editor"})
	if err != nil || len(events) != 1 {
		t.Fatalf("place %v %v", events, err)
	}
	all = lookup()
	if all[[2]string{"401", "anatomy"}].DraftHours != 2 || all[[2]string{"417", "anatomy"}].DraftHours != 0 {
		t.Fatalf("group balances %v", all)
	}
	failed := proto.CloneOf(plan)
	failed.Disciplines[0].PlannedHours = 1
	if _, err := svc.SaveCoursePlan(ctx, failed); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("plan below placed hours %v", err)
	}
	failed = proto.CloneOf(plan)
	failed.Calendar[0].Type = holidays
	if _, err := svc.SaveCoursePlan(ctx, failed); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("calendar invalidates draft %v", err)
	}
	failed = proto.CloneOf(plan)
	failed.Groups = []string{"417"}
	if _, err := svc.SaveCoursePlan(ctx, failed); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("delete charged row %v", err)
	}
	failed = proto.CloneOf(plan)
	failed.Calendar[1].DateFrom = "2026-12-12"
	if _, err := svc.SaveCoursePlan(ctx, failed); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("calendar gap %v", err)
	}
	plan.Groups = []string{"401", "409"}
	plan.Disciplines[0].PlannedHours = 10
	updated, err := svc.SaveCoursePlan(ctx, plan)
	if err != nil {
		t.Fatal(err)
	}
	stale := proto.CloneOf(plan)
	stale.Groups = []string{"401", "410"}
	if _, err := svc.SaveCoursePlan(ctx, stale); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale writer %v", err)
	}
	all = lookup()
	row := all[[2]string{"401", "anatomy"}]
	if len(all) != 7 || row.Id != item.Id || row.PlannedHours != 10 || row.DraftHours != 2 || all[[2]string{"409", "anatomy"}].PlannedHours != 10 || all[[2]string{"417", "chem"}] != nil {
		t.Fatalf("update propagation %v", all)
	}
	if !proto.Equal(all[[2]string{"417", "simulation"}], custom) {
		t.Fatal("plan update changed the standalone workload")
	}
	catalog, err := svc.Catalog(ctx, true)
	if err != nil || len(catalog.Periods) != 6 {
		t.Fatalf("periods %v %v", catalog, err)
	}
	if !slices.ContainsFunc(catalog.Periods, func(span *pb.AcademicPeriod) bool { return proto.Equal(span, legacy) }) {
		t.Fatal("existing matching period lost its identity")
	}
	for _, span := range catalog.Periods {
		if span.Audience.Group == "417" {
			t.Fatal("removed group kept inherited period")
		}
	}
	span := proto.CloneOf(catalog.Periods[0])
	span.Type = 3
	if err := svc.SaveCatalog(ctx, &pb.Catalog{Periods: []*pb.AcademicPeriod{span}}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("direct period edit %v", err)
	}
	faculty.Name = "Лечебный факультет"
	if _, err := svc.SaveFaculty(ctx, faculty); err != nil {
		t.Fatal(err)
	}
	fetched, err := svc.CoursePlans(ctx, &rpc.CoursePlanFetchRequest{TermId: "term"})
	if err != nil || len(fetched.Plans) != 2 {
		t.Fatalf("fetch %v %v", fetched, err)
	}
	for _, p := range fetched.Plans {
		if p.Id == plan.Id && p.Revision != updated.Revision {
			t.Fatalf("plan after faculty rename %v", p)
		}
	}
	if lookup()[[2]string{"401", "anatomy"}].FacultyName != faculty.Name {
		t.Fatal("faculty rename did not propagate to workload")
	}
}

func TestCoursePlanInheritsNewSubjectDepartment(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	admin := client.as("admin")
	if _, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{
		Faculty: &rpc.Faculty{Id: "medicine", Name: "Лечебный факультет"},
	}, admin)); err != nil {
		t.Fatal(err)
	}
	const start, end = "2026-09-01", "2027-01-31"
	plan := &rpc.CoursePlan{Id: "plan", TermId: "term", FacultyId: "medicine", Course: 3,
		DateFrom: start, DateTo: end, Groups: []string{"301"},
		Calendar: []*rpc.CoursePeriod{{Type: scheduleenum.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: start, DateTo: end}},
		Disciplines: []*rpc.CourseDiscipline{
			{Id: "lecture", SubjectId: "subject", InstructorId: "teacher", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, PlannedHours: 4, HoursPerClass: 2},
			{Id: "practice", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 4, HoursPerClass: 2},
		}}
	for range 2 {
		saved, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin))
		if err != nil || saved.Msg.GetPlan().GetRevision() != 1 || saved.Msg.Plan.Disciplines[0].DepartmentId != plannerDepartment {
			t.Fatalf("save or retry plan with one department for the subject: %v, %v", saved, err)
		}
	}
}

func curriculumServer(t *testing.T, store *storage.Storage) (*httptest.Server, string) {
	t.Helper()
	mux := http.NewServeMux()
	mux.Handle(mdmconnect.NewUserServiceHandler(testDirectory{}))
	mux.Handle(mdmconnect.NewUserDirectoryServiceHandler(testDirectory{}))
	mdm := httptest.NewServer(mux)
	t.Cleanup(mdm.Close)
	users := mdmconnect.NewUserServiceClient(mdm.Client(), mdm.URL)
	profiles := mdmconnect.NewUserDirectoryServiceClient(mdm.Client(), mdm.URL)
	token := rand.Text()
	svc := service.New(store, time.UTC, grpc.Students(profiles))
	_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, users, profiles, slog.New(slog.NewTextHandler(io.Discard, nil))), connect.WithInterceptors(grpc.Authenticate(token, users, profiles)))
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return server, token
}

func TestCoursePlanAccess(t *testing.T) {
	store := storage.New(testDatabase(t)(t))
	server, token := curriculumServer(t, store)
	client := serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL)
	ctx := t.Context()
	for _, user := range []string{"student", "teacher", "scheduler", "admin"} {
		headers := map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
		out, err := client.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: "term"}, headers))
		if user == "student" || user == "teacher" {
			if connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("read curriculum as %s: %v", user, err)
			}
		} else if err != nil || out.Msg.CanManage != (user == "admin") {
			t.Fatalf("read curriculum as %s: %v %v", user, out, err)
		}
		_, err = client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: &rpc.Faculty{Id: "f", Name: "Факультет"}}, headers))
		_, planErr := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: &rpc.CoursePlan{}}, headers))
		if user == "admin" {
			if err != nil || connect.CodeOf(planErr) != connect.CodeInvalidArgument {
				t.Fatalf("faculty or plan validation: %v %v", err, planErr)
			}
		} else if connect.CodeOf(err) != connect.CodePermissionDenied || connect.CodeOf(planErr) != connect.CodePermissionDenied {
			t.Fatalf("write curriculum as %s: %v %v", user, err, planErr)
		}
	}
}

func TestCoursePlanFetchFilters(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	admin := f.as("admin")
	const spring, springFrom, springTo = "spring", "2027-02-01", "2027-06-30"
	didactics := &pb.Subject{Id: "didactics", Name: "Дидактика", DepartmentId: plannerDepartment}
	hygiene := &pb.Subject{Id: "hygiene", Name: "Гигиена", DepartmentId: int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)}
	_, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Terms:    []*pb.Term{{Id: spring, Name: "Весенний семестр", DateFrom: springFrom, DateTo: springTo}},
		Subjects: []*pb.Subject{didactics, hygiene},
	}}, admin))
	if err != nil {
		t.Fatal(err)
	}
	for _, faculty := range []*rpc.Faculty{
		{Id: "pedagogy", Name: "Педагогический факультет"},
		{Id: "medicine", Name: "Лечебный факультет"},
	} {
		if _, err := f.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: faculty}, admin)); err != nil {
			t.Fatal(err)
		}
	}
	fall := baseTestCatalog().Terms[0]
	saved := map[string]*rpc.CoursePlan{}
	for _, plan := range []*rpc.CoursePlan{
		{Id: "pedagogy-3", TermId: fall.Id, FacultyId: "pedagogy", Course: 3, DateFrom: fall.DateFrom, DateTo: fall.DateTo},
		{Id: "pedagogy-4", TermId: fall.Id, FacultyId: "pedagogy", Course: 4, DateFrom: fall.DateFrom, DateTo: fall.DateTo},
		{Id: "medicine-3", TermId: fall.Id, FacultyId: "medicine", Course: 3, DateFrom: fall.DateFrom, DateTo: fall.DateTo},
		{Id: "pedagogy-3-spring", TermId: spring, FacultyId: "pedagogy", Course: 3, DateFrom: springFrom, DateTo: springTo},
	} {
		plan.Disciplines = []*rpc.CourseDiscipline{{Id: plan.Id + "-discipline", SubjectId: "subject", DepartmentId: plannerDepartment,
			Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 4, HoursPerClass: 2}}
		if plan.Id == "pedagogy-3" {
			plan.Disciplines[0].SubjectId = didactics.Id
			plan.Disciplines = append(plan.Disciplines,
				&rpc.CourseDiscipline{Id: "lecture", SubjectId: didactics.Id, DepartmentId: didactics.DepartmentId, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, PlannedHours: 4, HoursPerClass: 2},
				&rpc.CourseDiscipline{Id: "hygiene", SubjectId: hygiene.Id, DepartmentId: hygiene.DepartmentId, Type: scheduleenum.EventType_EVENT_TYPE_CLASS, PlannedHours: 4, HoursPerClass: 2})
		}
		plan.Calendar = []*rpc.CoursePeriod{{Type: scheduleenum.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: plan.DateFrom, DateTo: plan.DateTo}}
		out, err := f.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin))
		if err != nil {
			t.Fatal(err)
		}
		saved[plan.Id] = out.Msg.Plan
	}
	for _, tc := range []struct {
		name    string
		faculty string
		course  int32
		want    []string
	}{
		{name: "term only", want: []string{"medicine-3", "pedagogy-3", "pedagogy-4"}},
		{name: "faculty only", faculty: "pedagogy", want: []string{"pedagogy-3", "pedagogy-4"}},
		{name: "course only", course: 3, want: []string{"medicine-3", "pedagogy-3"}},
		{name: "faculty and course", faculty: "pedagogy", course: 3, want: []string{"pedagogy-3"}},
		{name: "no match", faculty: "medicine", course: 4},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out, err := f.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: fall.Id, FacultyId: tc.faculty, Course: tc.course}, admin))
			if err != nil {
				t.Fatal(err)
			}
			if len(out.Msg.Plans) != len(tc.want) || len(out.Msg.Faculties) != 2 || !out.Msg.CanManage {
				t.Fatalf("unexpected fetch response: %v", out.Msg)
			}
			for i, id := range tc.want {
				if !proto.Equal(out.Msg.Plans[i], saved[id]) {
					t.Errorf("plan %d = %v, want %v", i, out.Msg.Plans[i], saved[id])
				}
			}
		})
	}
	for _, course := range []int32{-1, 7} {
		_, err := f.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: fall.Id, Course: course}, admin))
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("invalid course %d: %v", course, err)
		}
	}

	const subjects = rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS
	filter := &rpc.CoursePlanFetchRequest{TermId: fall.Id, FacultyId: "pedagogy", Course: 3}
	check := func(req *rpc.CatalogFetchRequest, want ...*pb.Subject) {
		t.Helper()
		out, err := f.CatalogFetch(ctx, signed(req, f.as("scheduler")))
		if err != nil || !proto.Equal(out.Msg, &rpc.CatalogFetchResponse{Catalog: &pb.Catalog{Subjects: want}}) {
			t.Fatalf("subjects for %v: got %v, %v, want %v", req, out, err, want)
		}
	}
	req := &rpc.CatalogFetchRequest{Projection: subjects, CoursePlan: filter}
	check(req, hygiene, didactics)
	check(&rpc.CatalogFetchRequest{Projection: subjects, CoursePlan: filter, DepartmentId: plannerDepartment}, didactics)
	check(&rpc.CatalogFetchRequest{Projection: subjects, DepartmentId: hygiene.DepartmentId}, hygiene)
	if _, err := f.CatalogFetch(ctx, signed(req, f.as("catalog-editor"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("catalog editor read course plans: %v", err)
	}
	for _, invalid := range []*rpc.CatalogFetchRequest{
		{CoursePlan: filter},
		{Projection: subjects, DepartmentRoomsOnly: true, CoursePlan: filter},
		{Projection: subjects, DepartmentId: -1},
		{Projection: subjects, CoursePlan: &rpc.CoursePlanFetchRequest{Course: 3}},
		{Projection: subjects, CoursePlan: &rpc.CoursePlanFetchRequest{TermId: fall.Id, Course: 7}},
	} {
		if _, err := f.CatalogFetch(ctx, signed(invalid, admin)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("invalid subject filter %v: %v", invalid, err)
		}
	}
	plan := saved["pedagogy-3"]
	if _, err := f.CoursePlanDelete(ctx, signed(&rpc.CoursePlanDeleteRequest{PlanId: plan.Id, Revision: plan.Revision}, admin)); err != nil {
		t.Fatal(err)
	}
	check(req)
}
