package grpc_test

import (
	"dvgmu/schedula/internal/storage"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestAnnualCoursePlan(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	admin := client.as("admin")
	year := &pb.Term{Id: "year", Name: "Учебный год 2027/28", DateFrom: "2027-09-01", DateTo: "2028-08-31", AcademicYear: 2027}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Terms: []*pb.Term{year}}}, admin)); err != nil {
		t.Fatal(err)
	}
	if _, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: &rpc.Faculty{Id: "medicine", Name: "Лечебное дело"}}, admin)); err != nil {
		t.Fatal(err)
	}
	plan := func(id string, semester int32, from, to string) *rpc.CoursePlan {
		return &rpc.CoursePlan{Id: id, Semester: semester, TermId: year.Id, FacultyId: "medicine", Course: 3, Groups: []string{"301"},
			DateFrom: from, DateTo: to, Calendar: []*rpc.CoursePeriod{{Type: scheduleenum.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: from, DateTo: to}},
			Disciplines: []*rpc.CourseDiscipline{{Id: "lecture", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, PlannedHours: 8, HoursPerClass: 2}}}
	}
	pair := &rpc.CoursePlanSaveRequest{Plan: plan("first", 1, year.DateFrom, "2028-02-07"), SecondPlan: plan("second", 2, "2028-02-08", year.DateTo)}
	fetch := func() []*rpc.CoursePlan {
		t.Helper()
		rows, err := client.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: year.Id}, admin))
		if err != nil {
			t.Fatal(err)
		}
		return rows.Msg.Plans
	}
	bad := proto.CloneOf(pair)
	bad.SecondPlan.Disciplines[0].SubjectId = "missing"
	if _, err := client.CoursePlanSave(ctx, signed(bad, admin)); connect.CodeOf(err) != connect.CodeInvalidArgument || len(fetch()) != 0 {
		t.Fatalf("invalid second semester should roll back the first: %v", err)
	}
	if preview, err := client.CoursePlanPreview(ctx, signed(pair, admin)); err != nil || preview.Msg.GetSecondPlan().GetRevision() != 1 || len(fetch()) != 0 {
		t.Fatalf("preview: %v, %v", preview, err)
	}
	for range 2 {
		saved, err := client.CoursePlanSave(ctx, signed(pair, admin))
		if err != nil || saved.Msg.GetPlan().GetRevision() != 1 || saved.Msg.GetSecondPlan().GetRevision() != 1 {
			t.Fatalf("annual save or retry: %v, %v", saved, err)
		}
	}
	rows := fetch()
	if len(rows) != 2 || rows[0].Semester != 1 || rows[1].Semester != 2 {
		t.Fatalf("semesters: %v", rows)
	}
	change := &rpc.CoursePlanSaveRequest{Plan: rows[0], SecondPlan: rows[1]}
	change.Plan.DateTo, change.Plan.Calendar[0].DateTo = "2028-02-14", "2028-02-14"
	if _, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: change.Plan}, admin)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("single edit overlapping second semester: %v", err)
	}
	change.SecondPlan.DateFrom, change.SecondPlan.Calendar[0].DateFrom = "2028-02-15", "2028-02-15"
	if _, err := client.CoursePlanSave(ctx, signed(change, admin)); err != nil {
		t.Fatalf("move boundary: %v", err)
	}
	work, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: year.Id}, admin))
	if err != nil || len(work.Msg.Items) != 2 {
		t.Fatalf("separate workloads: %v, %v", work, err)
	}
	expected := map[string]*rpc.CoursePlan{"first": change.Plan, "second": change.SecondPlan}
	for _, item := range work.Msg.Items {
		p := expected[item.CoursePlanId]
		if p == nil || item.Semester != p.Semester || item.DateFrom != p.DateFrom || item.DateTo != p.DateTo {
			t.Fatalf("wrong semester workload: %v", item)
		}
		delete(expected, item.CoursePlanId)
		day := []string{"", "2028-02-07", "2028-02-21"}[item.Semester]
		_, err = client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day:         &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: day, DepartmentId: plannerDepartment, Repeat: &rpc.WorkloadRepeat{DateTo: day, Weekday: 1, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}},
			StartMinute: 510, SelectedDates: []string{day}, RequestId: "12345678-1000-4000-8000-0000000000" + day[8:],
		}, client.as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
	}
	for i, day := range []string{"2028-02-07", "2028-02-21"} {
		board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{
			DepartmentId: plannerDepartment, TermId: year.Id, Semester: int32(i + 1), MinBreak: 10,
		}, client.as("head")))
		if err != nil || len(board.Msg.Lessons) != 1 || board.Msg.Lessons[0].Events[0].Details.Date != day {
			t.Fatalf("semester %d: %v %v", i+1, board, err)
		}
	}
	other := plan("fourth-course", 2, "2028-02-07", year.DateTo)
	other.Course, other.Groups = 4, []string{"402"}
	if _, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: other}, admin)); err != nil {
		t.Fatal(err)
	}
	work, err = client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: year.Id}, admin))
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range work.Msg.Items {
		if item.CoursePlanId != other.Id {
			continue
		}
		day := other.DateFrom
		_, err = client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day:         &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: day, DepartmentId: plannerDepartment, Repeat: &rpc.WorkloadRepeat{DateTo: day, Weekday: 1, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}},
			StartMinute: 730, SelectedDates: []string{day}, RequestId: "12345678-1000-4000-8000-000000000033",
		}, client.as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := client.db.Exec("UPDATE events SET instructor_id='teacher' WHERE term_id=? AND date=?", year.Id, other.DateFrom).Error; err != nil {
		t.Fatal(err)
	}
	store := storage.New(client.db)
	term, err := store.Term(ctx, year.Id)
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []string{"301", "402"} {
		semester := int32(i + 1)
		groups, err := store.InstructorGroups(ctx, term, "teacher", semester)
		if err != nil || !slices.Equal(groups, []string{want}) {
			t.Fatalf("semester %d groups: %v %v", semester, groups, err)
		}
		board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{
			DepartmentId: plannerDepartment, TermId: year.Id, Semester: semester, MinBreak: 10, MakeupsOnly: true,
		}, client.as("head")))
		if err != nil || board.Msg.SemesterFrom > other.DateFrom || board.Msg.SemesterTo < other.DateFrom || board.Msg.SemesterTo == "" {
			t.Fatalf("semester %d makeup dates: %v %v", semester, board, err)
		}
	}
	for _, invalid := range []*rpc.CoursePlan{
		plan("third", 1, year.DateFrom, "2027-10-01"),
		plan("missing", 0, year.DateFrom, "2027-10-01"),
		plan("extra", 3, year.DateFrom, "2027-10-01"),
	} {
		if _, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: invalid}, admin)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("invalid semester %v: %v", invalid, err)
		}
	}
}

func TestYearHolidaysAndMakeups(t *testing.T) {
	client, as, _ := plannerFixture(t)
	ctx := t.Context()
	y := &pb.Term{Id: "year", Name: "2027/28", AcademicYear: 2027, DateFrom: "2027-09-01", DateTo: "2028-08-31"}
	save := func(term *pb.Term) error {
		_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Terms: []*pb.Term{term}, Holidays: []*pb.Holiday{{Date: "2028-02-07", Name: "Праздник"}}}}, as("admin")))
		return err
	}
	bad := proto.CloneOf(y)
	bad.DateTo = "2028-01-31"
	if err := save(bad); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid year: %v", err)
	}
	if err := save(y); err != nil {
		t.Fatal(err)
	}
	bad = proto.CloneOf(y)
	bad.AcademicYear = 0
	if err := save(bad); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("year reverted: %v", err)
	}
	req := &rpc.DepartmentMakeupRequest{DepartmentId: plannerDepartment, TermId: y.Id, InstructorId: "teacher", RoomId: "b", StartWeek: 1, Weekday: 1, Hours: 2, StartMinute: 620, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}
	if _, err := client.DepartmentMakeup(ctx, signed(req, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("missing semester: %v", err)
	}
	req.Semester = 2
	preview, err := client.DepartmentMakeup(ctx, signed(req, as("head")))
	if err != nil || len(preview.Msg.Days) == 0 || preview.Msg.Days[0].Date != "2028-02-07" || preview.Msg.Days[0].Blocker == "" || preview.Msg.Confirmation == "" {
		t.Fatalf("holiday: %v %v", preview, err)
	}
	req.Confirmation = preview.Msg.Confirmation
	if _, err := client.DepartmentMakeup(ctx, signed(req, as("head"))); err != nil {
		t.Fatal(err)
	}
	for _, semester := range []int32{1, 2} {
		board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: y.Id, MinBreak: 10, MakeupsOnly: true, Semester: semester}, as("head")))
		if err != nil || (semester == 1) != (len(board.Msg.Makeups) == 0) {
			t.Fatalf("semester %d: %v %v", semester, board, err)
		}
		if semester == 2 {
			event := board.Msg.Makeups[0]
			const target = "2028-01-24"
			move := scheduleenum.ChangeType_CHANGE_TYPE_MOVE
			if _, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
				EventId: event.Id, Type: move, Date: target,
			}, as("teacher"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("options outside semester: %v", err)
			}
			if _, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
				EventId: event.Id, Revision: event.Revision, Type: move, Date: target,
				StartMinute: new(int32(620)), RoomId: "b", Reason: "Перенос отработки",
			}, as("teacher"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("makeup moved to another semester: %v", err)
			}
		}
	}
}

func TestCreateYearAlongsidePublicArchive(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	admin := client.as("admin")
	year := &pb.Term{Id: "year", Name: "Учебный год 2026/27", AcademicYear: 2026, DateFrom: "2026-09-01", DateTo: "2027-08-31"}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Terms: []*pb.Term{year}}}, admin)); err != nil {
		t.Fatal(err)
	}
	out, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, admin))
	if err != nil || len(out.Msg.Catalog.Terms) != 1 || !proto.Equal(out.Msg.Catalog.Terms[0], year) {
		t.Fatalf("planning years: %v, %v", out, err)
	}
	archive, err := storage.New(client.db).Term(ctx, "term")
	if err != nil || archive.AcademicYear != 0 || archive.Name != baseTestCatalog().Terms[0].Name {
		t.Fatalf("archive changed: %v, %v", archive, err)
	}
}
