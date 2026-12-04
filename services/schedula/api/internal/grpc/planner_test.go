package grpc_test

import (
	"crypto/rand"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdm "fesmu/contract/mdm/enum"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"fesmu/contract/schedula/service/serviceconnect"
	"gorm.io/gorm"
)

const plannerDepartment = int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII)

func plannerFixture(t *testing.T) (serviceconnect.SchedulaServiceClient, func(string) map[string]string, *rpc.WorkloadItem) {
	return plannerFixtureWithDirectory(t, testDirectory{})
}

func plannerFixtureWithDirectory(t *testing.T, directory testDirectory) (serviceconnect.SchedulaServiceClient, func(string) map[string]string, *rpc.WorkloadItem) {
	t.Helper()
	return plannerFixtureWithDB(t, testDatabase(t)(t), directory)
}

func plannerFixtureWithDB(t *testing.T, db *gorm.DB, directory testDirectory) (serviceconnect.SchedulaServiceClient, func(string) map[string]string, *rpc.WorkloadItem) {
	t.Helper()
	ctx := t.Context()
	mux := http.NewServeMux()
	mux.Handle(mdmconnect.NewUserServiceHandler(directory))
	mux.Handle(mdmconnect.NewUserDirectoryServiceHandler(directory))
	dir := httptest.NewServer(mux)
	t.Cleanup(dir.Close)
	teachers := mdmconnect.NewUserDirectoryServiceClient(dir.Client(), dir.URL)
	users := mdmconnect.NewUserServiceClient(dir.Client(), dir.URL)
	svc := service.New(storage.New(db), time.UTC, grpc.Students(teachers), "term")
	token := rand.Text()
	_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, users, teachers, slog.New(slog.NewTextHandler(io.Discard, nil))), connect.WithInterceptors(grpc.Authenticate(token, users, teachers)))
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	client := serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL)
	as := func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
	if err := svc.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Декабрь", DateFrom: "2026-11-30", DateTo: "2026-12-26"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Терапия"}},
		Sites:    []*pb.Site{{Id: "site", Name: "Корпус", Address: "Учебная"}},
		Rooms:    []*pb.Room{{Id: "a", Name: "Ауд. 101", Site: &pb.Site{Id: "site"}, Capacity: 40, ClosesAt: 1335}, {Id: "b", Name: "Ауд. 102", Site: &pb.Site{Id: "site"}, Capacity: 40, ClosesAt: 1335}},
		Bookings: []*pb.Booking{{Id: "last", Title: "Бронь", RoomId: "b", Date: "2026-12-21", StartMinute: 615, DurationMinutes: 45}},
	}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"a", "b"} {
		if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: id}, Assigned: true}, as("scheduler"))); err != nil {
			t.Fatal(err)
		}
	}
	row, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_LECTURE, Audiences: []*pb.Audience{{Group: "301", Course: 3}}, PlannedHours: 8, HoursPerClass: 2, DateFrom: "2026-11-30", DateTo: "2026-12-26"}}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	return client, as, row.Msg.Item
}

func TestDepartmentPlanner(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	board := &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10}
	caps, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{CapabilitiesOnly: true}, as("head")))
	if err != nil || !slices.Equal(caps.Msg.AssignmentDepartments, []int32{plannerDepartment}) || caps.Msg.CanEdit || caps.Msg.CanPublish {
		t.Fatalf("head capabilities: %v %v", caps, err)
	}
	for _, user := range []string{"scheduler", "teacher", "student", "foreign-head"} {
		if _, err := client.DepartmentBoardFetch(ctx, signed(board, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s read department: %v", user, err)
		}
	}
	if _, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, as("head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("head read workload: %v", err)
	}
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: item.DateFrom, DepartmentId: plannerDepartment, Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_EVEN}}
	second, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
		TermId: item.TermId, SubjectId: item.SubjectId, DepartmentId: plannerDepartment, Type: item.Type,
		Audiences: []*pb.Audience{{Group: "402", Course: 4}}, PlannedHours: 8, HoursPerClass: 2, DateFrom: item.DateFrom, DateTo: item.DateTo,
	}}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE workload_items SET department_id = 0, instructor_id = 'teacher' WHERE id = ?", second.Msg.Item.Id).Error; err != nil {
		t.Fatal(err)
	}
	day.AdditionalWorkloads = []*rpc.WorkloadRef{{Id: second.Msg.Item.Id, Revision: second.Msg.Item.Revision}}
	counts, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId, Lecture: &rpc.LectureWorkloadFilter{
		SubjectId: item.SubjectId, Date: day.Date, IncludeAllPeriods: true,
	}}, as("scheduler")))
	if err != nil || len(counts.Msg.Items) != 2 {
		t.Fatalf("lecture attendance before instructor assignment: %v %v", counts, err)
	}
	for _, row := range counts.Msg.Items {
		want := map[string]int32{item.Id: 20, second.Msg.Item.Id: 12}[row.Id]
		if want == 0 || !slices.Equal(row.AudienceAttendance, []int32{want}) {
			t.Fatalf("attendance for group %s: %v", row.Audiences[0].Group, row.AudienceAttendance)
		}
	}
	grid := func() *rpc.GroupDay {
		t.Helper()
		r, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{Day: day, Group: "301"}, as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg.Days[0]
	}
	mon := grid()
	if !slices.Equal(mon.Dates, []string{"2026-12-07", "2026-12-21"}) || mon.GetBestStart() != 510 {
		t.Fatalf("even Mondays: %v", mon)
	}
	legacyFirst := &rpc.WorkloadDay{WorkloadId: second.Msg.Item.Id, Revision: second.Msg.Item.Revision,
		AdditionalWorkloads: []*rpc.WorkloadRef{{Id: item.Id, Revision: item.Revision}},
		Date:                day.Date, DepartmentId: day.DepartmentId, Repeat: day.Repeat}
	preview, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{Day: legacyFirst, Group: "402", PreviewStart: new(int32(510))}, as("scheduler")))
	if err != nil || len(preview.Msg.Days) != 1 || !slices.Equal(preview.Msg.Days[0].Dates, mon.Dates) || preview.Msg.Days[0].Slots[0].Blocker != "" {
		t.Fatalf("preview using the legacy workload first: %v %v", preview, err)
	}
	place := &rpc.WorkloadPlaceRequest{Day: day, StartMinute: 510, SelectedDates: mon.Dates, RequestId: "12345678-1000-4000-8000-000000000001"}
	placed, err := client.WorkloadPlace(ctx, signed(place, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	again, err := client.WorkloadPlace(ctx, signed(place, as("scheduler")))
	if err != nil || !slices.Equal(placed.Msg.EventIds, again.Msg.EventIds) {
		t.Fatalf("replayed placement: %v, %v", again, err)
	}
	if grid().Slots[0].Blocker == "" {
		t.Fatal("overlap on even weeks available")
	}
	day.Repeat.Recurrence = enums.Recurrence_RECURRENCE_ODD
	odd := grid()
	if odd.Slots[0].Blocker != "" || len(odd.Dates) != 2 {
		t.Fatalf("odd Mondays: %v", odd)
	}
	place.RequestId = "12345678-1000-4000-8000-000000000002"
	place.SelectedDates = odd.Dates
	oddPlaced, err := client.WorkloadPlace(ctx, signed(place, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	balance := func(drafts, published int32) {
		t.Helper()
		r, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, as("scheduler")))
		if err != nil || len(r.Msg.Items) != 2 {
			t.Fatalf("workload rows: %v %v", r, err)
		}
		for _, row := range r.Msg.Items {
			if row.DraftHours != drafts || row.PublishedHours != published {
				t.Fatalf("balance: %v", row)
			}
		}
	}
	balance(8, 0)
	if _, err = client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: oddPlaced.Msg.EventId, Revision: 1, Series: true}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	balance(4, 0)
	fetch := func() *rpc.DepartmentLesson {
		t.Helper()
		r, err := client.DepartmentBoardFetch(ctx, signed(board, as("head")))
		if err != nil || len(r.Msg.Lessons) != 1 || len(r.Msg.Instructors) != 1 {
			t.Fatalf("board: %v %v", r, err)
		}
		return r.Msg.Lessons[0]
	}
	lesson := fetch()
	if len(lesson.Events) != 2 || lesson.Events[0].Details.InstructorId != "" || lesson.Events[0].Details.RoomId != "" || lesson.Rooms[1].Blocker == "" || lesson.Rooms[0].Blocker != "" {
		t.Fatalf("initial options: %v", lesson)
	}
	refs := func(l *rpc.DepartmentLesson) []*rpc.WorkloadRef {
		var out []*rpc.WorkloadRef
		for _, e := range l.Events {
			out = append(out, &rpc.WorkloadRef{Id: e.Id, Revision: e.Revision})
		}
		return out
	}
	assign := &rpc.DepartmentAssignRequest{Board: board, Members: refs(lesson), Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "b"}}
	for _, u := range []string{"foreign-head", "scheduler"} {
		if _, err := client.DepartmentAssign(ctx, signed(assign, as(u))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s assigned resource: %v", u, err)
		}
	}
	assign.Board = &rpc.DepartmentBoardFetchRequest{DepartmentId: int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY), TermId: board.TermId, MinBreak: board.MinBreak}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("foreign-head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("foreign event with authorized board: %v", err)
	}
	assign.Board = board
	public, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: item.DateFrom, DateTo: item.DateTo}}, as("student")))
	if err != nil || len(public.Msg.Events) != 0 {
		t.Fatalf("drafts in public calendar: %v %v", public, err)
	}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ignored last-date booking: %v", err)
	}
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher-2"}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("foreign instructor: %v", err)
	}
	if pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: placed.Msg.EventId, Revision: 1, Series: true}, as("publisher"))); err != nil || len(pub.Msg.Issues) == 0 || len(pub.Msg.Events) > 0 {
		t.Fatalf("incomplete publication: %v %v", pub, err)
	}
	assign.Resource = &rpc.DepartmentAssignRequest_RoomId{RoomId: "a"}
	assign.Suggested = true
	assign.VisibleWeeks = enums.Recurrence_RECURRENCE_WEEKLY
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale revision: %v", err)
	}
	assign.Members = refs(fetch())
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	for _, e := range fetch().Events {
		if len(e.Details.Audiences) != 2 || e.Details.GetStartMinute() != 510 || e.Details.RoomId != "a" || e.Details.InstructorId != "teacher" || e.Revision != 3 {
			t.Fatalf("changed interval or partial write: %v", e)
		}
	}
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: placed.Msg.EventId, Revision: 3, Series: true}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 2 {
		t.Fatalf("publication: %v %v", pub, err)
	}
	balance(0, 4)
	mine, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: &pb.ScheduleFilter{DateFrom: item.DateFrom, DateTo: item.DateTo}}, as("teacher")))
	if err != nil || len(mine.Msg.Events) != 2 {
		t.Fatalf("personal calendar: %v %v", mine, err)
	}
}

func TestGroupWeekPlacementFromSelectedDate(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	office := as("scheduler")
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, DepartmentId: item.DepartmentId, Date: "2026-12-14",
		Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}}
	start := int32(510)
	preview, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{Day: day, Group: "301", PreviewStart: &start}, office))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"2026-12-14", "2026-12-21"}
	if len(preview.Msg.Days) != 1 || !slices.Equal(preview.Msg.Days[0].Dates, want) || preview.Msg.Days[0].Slots[0].Blocker != "" {
		t.Fatalf("preview from %s: %v", day.Date, preview.Msg.Days)
	}
	place := &rpc.WorkloadPlaceRequest{Day: day, StartMinute: start, RequestId: "12345678-1000-4000-8000-000000000003",
		SelectedDates: []string{"2026-12-07", "2026-12-14"}}
	if _, err := client.WorkloadPlace(ctx, signed(place, office)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("placement before %s: %v", day.Date, err)
	}
	place.SelectedDates = preview.Msg.Days[0].Dates
	if _, err := client.WorkloadPlace(ctx, signed(place, office)); err != nil {
		t.Fatal(err)
	}
	board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{DepartmentId: item.DepartmentId, TermId: item.TermId, MinBreak: 10}, as("head")))
	if err != nil {
		t.Fatal(err)
	}
	if len(board.Msg.Lessons) != 1 {
		t.Fatalf("department lessons: %v", board.Msg.Lessons)
	}
	var dates []string
	for _, event := range board.Msg.Lessons[0].Events {
		dates = append(dates, event.Details.Date)
	}
	slices.Sort(dates)
	if !slices.Equal(dates, want) {
		t.Fatalf("saved dates: got %v, want %v", dates, want)
	}
}

func TestGroupWeekPartialPlacement(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	office := as("scheduler")
	dates := []string{"2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"}
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: item.DateFrom, DepartmentId: plannerDepartment,
		Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}}
	place := func(start int32, selected []string, key string) (*rpc.WorkloadPlaceResponse, error) {
		res, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{Day: day, StartMinute: start, SelectedDates: selected, RequestId: key}, office))
		if err != nil {
			return nil, err
		}
		return res.Msg, nil
	}
	preview := func(start, remaining, count int32) *rpc.GroupSlot {
		t.Helper()
		res, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{Day: day, Group: "301", AllowPartial: true, PreviewStart: &start}, office))
		if err != nil {
			t.Fatal(err)
		}
		slot := res.Msg.Days[0].Slots[0]
		if res.Msg.GetRemainingHours() != remaining || slot.AvailableCount != count || !slices.Equal(res.Msg.Days[0].Dates, dates) {
			t.Fatalf("preview at %d: %v", start, res.Msg)
		}
		return slot
	}
	first := "12345678-1000-4000-8000-000000000011"
	placed, err := place(510, []string{dates[0], dates[2]}, first)
	if err != nil || len(placed.EventIds) != 2 {
		t.Fatalf("partial placement: %v %v", placed, err)
	}
	again, err := place(510, []string{dates[2], dates[0]}, first)
	if err != nil || !slices.Equal(placed.EventIds, again.EventIds) {
		t.Fatalf("replayed subset: %v %v", again, err)
	}
	slot := preview(510, 4, 2)
	if slot.Blocker != "" || slot.DateBlockers[dates[0]] == "" || slot.DateBlockers[dates[2]] == "" || len(slot.DateBlockers) != 2 {
		t.Fatalf("partially occupied start: %v", slot)
	}
	second := "12345678-1000-4000-8000-000000000012"
	if _, err := place(510, dates[:2], second); err == nil {
		t.Fatal("accepted a conflicting subset")
	}
	if _, err := place(730, dates[:3], second); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("exceeded hours: %v", err)
	}
	if free := preview(730, 4, 4); free.Blocker != "" {
		t.Fatalf("free dates exceed remaining hours: %v", free)
	}
	if _, err := place(730, dates[1:3], second); err != nil {
		t.Fatal(err)
	}
	if preview(950, 0, 0).Blocker == "" {
		t.Fatal("expected exhausted workload")
	}
}

func TestDepartmentResourceOwnership(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	office := as("scheduler")
	_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Subjects: []*pb.Subject{
		{Id: item.SubjectId, Name: "Терапия"},
		{Id: "hygiene", Name: "Гигиена", DepartmentId: foreign},
	}}}, as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{SummaryOnly: true}, office))
	if err != nil || len(catalog.Msg.Catalog.Subjects) != 2 || catalog.Msg.Catalog.Subjects[0].DepartmentId != foreign || catalog.Msg.Catalog.Subjects[1].DepartmentId != plannerDepartment {
		t.Fatalf("catalog ownership after legacy save: %v, %v", catalog, err)
	}
	saveRoom := func(dep int32, assigned bool) error {
		_, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: &rpc.DepartmentRoom{DepartmentId: dep, RoomId: "a"}, Assigned: assigned}, office))
		return err
	}
	if err := saveRoom(foreign, true); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second room owner: %v", err)
	}
	input := &rpc.WorkloadItem{TermId: item.TermId, SubjectId: "hygiene", DepartmentId: plannerDepartment, Type: item.Type, Audiences: item.Audiences,
		PlannedHours: 2, HoursPerClass: 2, DateFrom: item.DateFrom, DateTo: item.DateTo}
	save := func() (*connect.Response[rpc.WorkloadSaveResponse], error) {
		return client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: input}, office))
	}
	if _, err := save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("workload with another department's subject: %v", err)
	}
	input.DepartmentId = 0
	if _, err := save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("workload without a department: %v", err)
	}
	input.DepartmentId = foreign
	work, err := save()
	if err != nil {
		t.Fatal(err)
	}
	day := &rpc.WorkloadDay{WorkloadId: work.Msg.Item.Id, Revision: 1, Date: item.DateFrom, DepartmentId: plannerDepartment,
		ExpectedAttendance: 20, Repeat: &rpc.WorkloadRepeat{DateTo: item.DateFrom, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}}
	place := &rpc.WorkloadPlaceRequest{Day: day, SelectedDates: []string{item.DateFrom}, StartMinute: 650, RequestId: "10000000-1000-4000-8000-000000000001"}
	if _, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{Day: day, Group: item.Audiences[0].Group}, office)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("foreign subject in preview: %v", err)
	}
	if _, err := client.WorkloadPlace(ctx, signed(place, office)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("foreign subject at placement: %v", err)
	}
	day.DepartmentId = foreign
	if _, err := client.WorkloadPlace(ctx, signed(place, office)); err != nil {
		t.Fatal(err)
	}
	day.WorkloadId, day.DepartmentId = item.Id, plannerDepartment
	place.StartMinute, place.RequestId = 510, "10000000-1000-4000-8000-000000000002"
	own, err := client.WorkloadPlace(ctx, signed(place, office))
	if err != nil {
		t.Fatal(err)
	}
	board := &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: item.TermId, MinBreak: 10}
	assign := &rpc.DepartmentAssignRequest{Board: board, Members: []*rpc.WorkloadRef{{Id: own.Msg.EventId, Revision: 1}}, Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "a"}}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	if err := saveRoom(plannerDepartment, false); err != nil {
		t.Fatal(err)
	}
	if err := saveRoom(foreign, true); err != nil {
		t.Fatal(err)
	}
	assign.Members[0].Revision = 2
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("assign room after transfer: %v", err)
	}
	for _, tc := range []struct {
		user, subject, room string
		dep                 int32
		teachers            int
	}{{"head", item.SubjectId, "b", plannerDepartment, 1}, {"foreign-head", "hygiene", "a", foreign, 0}} {
		board.DepartmentId = tc.dep
		response, err := client.DepartmentBoardFetch(ctx, signed(board, as(tc.user)))
		if err != nil {
			t.Fatal(err)
		}
		b := response.Msg
		if len(b.Rooms) != 1 || b.Rooms[0].Id != tc.room || len(b.Instructors) != tc.teachers || len(b.Lessons) != 1 {
			t.Fatalf("%s board: %v", tc.user, b)
		}
		l := b.Lessons[0]
		if len(l.Events) != 1 || l.Events[0].Subject.Id != tc.subject || l.Events[0].Room != nil || l.Events[0].Details.RoomId != "" ||
			len(l.Rooms) != 1 || l.Rooms[0].Id != tc.room || len(l.Instructors) != tc.teachers {
			t.Fatalf("%s lesson: %v", tc.user, l)
		}
		if len(b.Occupied) != 2 || !slices.ContainsFunc(b.Occupied, func(i *rpc.BusyInterval) bool { return i.Title == "Занято" && i.EventId == "" }) {
			t.Fatalf("%s cross-department occupancy: %v", tc.user, b.Occupied)
		}
	}
}

func TestCoursePlanBindsSubjectsWithoutGroups(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	admin := as("admin")
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Subjects: []*pb.Subject{{Id: "new", Name: "Новая дисциплина"}}}}, admin))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: &rpc.Faculty{Id: "faculty", Name: "Факультет"}}, admin)); err != nil {
		t.Fatal(err)
	}
	plan := &rpc.CoursePlan{Id: "plan", FacultyId: "faculty", TermId: item.TermId, Course: 1, DateFrom: item.DateFrom, DateTo: item.DateTo,
		Calendar: []*rpc.CoursePeriod{{Type: enums.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: item.DateFrom, DateTo: item.DateTo}},
		Disciplines: []*rpc.CourseDiscipline{
			{Id: "first", SubjectId: "new", DepartmentId: plannerDepartment, Type: item.Type, PlannedHours: 2, HoursPerClass: 2},
			{Id: "second", SubjectId: item.SubjectId, DepartmentId: foreign, Type: item.Type, PlannedHours: 2, HoursPerClass: 2},
		}}
	if _, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("plan with a foreign subject: %v", err)
	}
	plan.Disciplines[0].DepartmentId, plan.Disciplines[1].DepartmentId = foreign, plannerDepartment
	if _, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin)); err != nil {
		t.Fatal(err)
	}
	catalog, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{SummaryOnly: true}, admin))
	if err != nil || !slices.ContainsFunc(catalog.Msg.Catalog.Subjects, func(s *pb.Subject) bool { return s.Id == "new" && s.DepartmentId == foreign }) {
		t.Fatalf("subject binding without inherited workloads: %v, %v", catalog, err)
	}
}

func TestDepartmentRoomReplace(t *testing.T) {
	ctx := t.Context()
	client, as, _ := plannerFixture(t)
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	for _, actor := range []string{"student", "teacher", "publisher"} {
		if _, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{DepartmentRoomsOnly: true}, as(actor))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s can read room assignments: %v", actor, err)
		}
	}
	if _, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, as("room-reader"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("room reader can read the full catalog: %v", err)
	}
	replace := func(actor string, dep int32, expected ...int32) error {
		_, err := client.DepartmentRoomReplace(ctx, signed(&rpc.DepartmentRoomReplaceRequest{
			RoomId: "a", DepartmentId: dep, ExpectedDepartmentIds: expected,
		}, as(actor)))
		return err
	}
	assertDepartment := func(want ...int32) {
		t.Helper()
		for _, actor := range []string{"scheduler", "room-reader"} {
			catalog, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{DepartmentRoomsOnly: true}, as(actor)))
			if err != nil {
				t.Fatal(err)
			}
			if catalog.Msg.Catalog != nil || len(catalog.Msg.Instructors)+len(catalog.Msg.AcademicDurations)+len(catalog.Msg.StudentGroups) != 0 {
				t.Fatalf("%s received more than room assignments: %v", actor, catalog.Msg)
			}
			var ids []int32
			for _, link := range catalog.Msg.DepartmentRooms {
				if link.RoomId == "a" {
					ids = append(ids, link.DepartmentId)
				}
			}
			if !slices.Equal(ids, want) {
				t.Fatalf("room departments for %s = %v, want %v", actor, ids, want)
			}
		}
	}
	for _, actor := range []string{"head", "room-reader"} {
		if err := replace(actor, foreign, plannerDepartment); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s can replace a room assignment: %v", actor, err)
		}
	}
	if err := replace("scheduler", foreign); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("replace with stale departments: %v", err)
	}
	assertDepartment(plannerDepartment)
	for range 2 {
		if err := replace("scheduler", foreign, plannerDepartment); err != nil {
			t.Fatal(err)
		}
	}
	assertDepartment(foreign)
	if err := replace("scheduler", 0, plannerDepartment); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("clear with stale departments: %v", err)
	}
	assertDepartment(foreign)
	if err := replace("scheduler", 0, foreign); err != nil {
		t.Fatal(err)
	}
	assertDepartment()
}

func TestLegacySharedRoomRequiresOneDepartment(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	store := storage.New(db)
	svc := service.New(store, time.UTC, nil)
	if err := svc.SaveCatalog(ctx, &pb.Catalog{
		Sites: []*pb.Site{{Id: "site", Name: "Корпус", Address: "Учебная"}},
		Rooms: []*pb.Room{{Id: "room", Name: "101", Site: &pb.Site{Id: "site"}, Capacity: 40, ClosesAt: 1200}},
	}); err != nil {
		t.Fatal(err)
	}
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	if err := db.Exec("INSERT INTO department_rooms VALUES (?, 'room'), (?, 'room')", plannerDepartment, foreign).Error; err != nil {
		t.Fatal(err)
	}
	for _, dep := range []int32{plannerDepartment, foreign} {
		rooms, err := store.DepartmentRooms(ctx, dep)
		if err != nil || len(rooms) != 0 {
			t.Fatalf("ambiguous room visible to %d: %v, %v", dep, rooms, err)
		}
	}
	links, err := svc.DepartmentRooms(ctx)
	if err != nil || len(links) != 2 {
		t.Fatalf("office cannot resolve old assignments: %v, %v", links, err)
	}
	if err := svc.ReplaceDepartmentRoom(ctx, &rpc.DepartmentRoomReplaceRequest{RoomId: "room", DepartmentId: plannerDepartment, ExpectedDepartmentIds: []int32{foreign, plannerDepartment}}); err != nil {
		t.Fatal(err)
	}
	rooms, err := store.DepartmentRooms(ctx, plannerDepartment)
	if err != nil || len(rooms) != 1 || rooms[0].RoomID != "room" {
		t.Fatalf("resolved room: %v, %v", rooms, err)
	}
}

func TestDepartmentTransferRequests(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	dates := []string{"2026-12-07", "2026-12-21"}
	placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: item.DateFrom, DepartmentId: plannerDepartment,
			Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_EVEN}},
		StartMinute: 510, SelectedDates: dates, RequestId: "12345678-1000-4000-8000-000000000003",
	}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	first, second := placed.Msg.EventIds[0], placed.Msg.EventIds[1]
	board := func() *rpc.DepartmentBoardFetchResponse {
		t.Helper()
		r, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10}, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg
	}
	start := int32(620)
	move := &rpc.ChangeCreateRequest{Type: enums.ChangeType_CHANGE_TYPE_MOVE, RequestingDepartmentId: plannerDepartment,
		EventId: first, Revision: 1, Date: dates[1], StartMinute: &start, Reason: "  Учебная практика  "}
	create := func(user string) *pb.Change {
		t.Helper()
		r, err := client.ChangeCreate(ctx, signed(move, as(user)))
		if err != nil || r.Msg.Change == nil {
			t.Fatalf("submit: %v %v", r, err)
		}
		return r.Msg.Change
	}
	deniedCreate := func(user string, code connect.Code) {
		t.Helper()
		if _, err := client.ChangeCreate(ctx, signed(move, as(user))); connect.CodeOf(err) != code {
			t.Fatalf("%s create: %v", user, err)
		}
	}
	for _, user := range []string{"foreign-head", "teacher", "student", "reviewer"} {
		deniedCreate(user, connect.CodePermissionDenied)
	}
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	move.RequestingDepartmentId = foreign
	deniedCreate("foreign-head", connect.CodePermissionDenied)
	move.RequestingDepartmentId = plannerDepartment
	move.RoomId = "a"
	deniedCreate("head", connect.CodeInvalidArgument)
	move.RoomId, move.Reason = "", "  "
	deniedCreate("head", connect.CodeInvalidArgument)
	move.Reason = "  Учебная практика  "
	for _, blocked := range []int32{505, 510, 615, 1320} {
		start = blocked
		r, err := client.ChangeCreate(ctx, signed(move, as("head")))
		if err != nil || r.Msg.Change != nil || len(r.Msg.Issues) == 0 {
			t.Fatalf("blocked start %d: %v %v", start, r, err)
		}
	}
	start = 620
	req := create("head")
	if req.Reason != "Учебная практика" || req.RequestingDepartmentId != plannerDepartment || req.CanDecide || req.ReviewStep != 0 ||
		!slices.Equal(req.SeriesDates, dates) {
		t.Fatalf("request: %v", req)
	}
	deniedCreate("head", connect.CodeAlreadyExists)
	queue := func(user string, dep int32, count int) []*pb.Change {
		t.Helper()
		r, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{RequestingDepartmentId: &dep}, as(user)))
		if count < 0 {
			if connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s read queue %d: %v", user, dep, err)
			}
			return nil
		}
		if err != nil || len(r.Msg.Changes) != count {
			t.Fatalf("%s queue: %v %v", user, r, err)
		}
		return r.Msg.Changes
	}
	queue("head", 0, -1)
	queue("foreign-head", plannerDepartment, -1)
	queue("foreign-head", foreign, 0)
	queue("student", plannerDepartment, -1)
	if c := queue("head-colleague", plannerDepartment, 1)[0]; c.Id != req.Id || !slices.Equal(c.SeriesDates, dates) || !queue("reviewer", 0, 1)[0].CanDecide {
		t.Fatal("wrong queue visibility")
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: first}, as("reviewer")))
	if err != nil || len(history.Msg.Changes) != 1 || history.Msg.Changes[0].Id != req.Id {
		t.Fatalf("office event history: %v %v", history, err)
	}
	individual, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{}, as("reviewer")))
	if err != nil || len(individual.Msg.Changes) != 0 {
		t.Fatalf("individual queue: %v %v", individual, err)
	}
	if b := board(); len(b.Lessons) != 1 || b.Lessons[0].Events[0].Details.Date != dates[0] {
		t.Fatalf("pending move applied: %v", b)
	}
	decision := &rpc.ChangeDecideRequest{Id: req.Id}
	decide := func(user string) (*rpc.ChangeDecideResponse, error) {
		r, err := client.ChangeDecide(ctx, signed(decision, as(user)))
		if err != nil {
			return nil, err
		}
		return r.Msg, nil
	}
	for _, u := range []string{"head", "head-colleague", "kafedra-reviewer", "scheduler"} {
		if _, err := decide(u); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s decided: %v", u, err)
		}
	}
	decision.Decision = "  "
	if _, err := decide("reviewer"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("blank rejection: %v", err)
	}
	decision.Decision = "Группа на практике"
	if _, err := decide("reviewer"); err != nil {
		t.Fatal(err)
	}
	if c := queue("head-colleague", plannerDepartment, 1)[0]; c.Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED || c.Decision != decision.Decision {
		t.Fatalf("missing rejection: %v", c)
	}

	req = create("head")
	move.EventId = second
	competing := create("head-colleague")
	decision = &rpc.ChangeDecideRequest{Id: req.Id, Approve: true}
	approved, err := decide("reviewer")
	if err != nil || approved.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("approval: %v %v", approved, err)
	}
	if _, err = decide("reviewer"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("replayed decision: %v", err)
	}
	decision.Id = competing.Id
	if r, err := decide("reviewer"); err != nil || r.Change != nil || len(r.Issues) == 0 {
		t.Fatalf("new conflict: %v %v", r, err)
	}
	b := board()
	if len(b.Lessons) != 2 {
		t.Fatalf("single-date move: %v", b.Lessons)
	}
	for _, l := range b.Lessons {
		e := l.Events[0]
		if e.Details.Date != dates[1] || e.DepartmentId != plannerDepartment || e.Status != enums.EventStatus_EVENT_STATUS_DRAFT {
			t.Fatalf("ownership or date: %v", e)
		}
		if e.Id == first && (e.Revision != 2 || e.SeriesId != "" || e.Details.GetStartMinute() != 620) ||
			e.Id == second && (e.Revision != 1 || e.SeriesId == "" || e.Details.GetStartMinute() != 510) {
			t.Fatalf("wrong occurrence: %v", e)
		}
	}
	if !slices.ContainsFunc(queue("head", plannerDepartment, 3), func(c *pb.Change) bool {
		return c.Id == req.Id && c.Status == enums.ChangeStatus_CHANGE_STATUS_APPROVED && slices.Equal(c.SeriesDates, dates)
	}) {
		t.Fatal("original series dates missing after the moved lesson left the series")
	}
	decision.Approve, decision.Decision = false, "Время уже занято"
	if _, err := decide("reviewer"); err != nil {
		t.Fatal(err)
	}
	start = 750
	stale := create("head")
	assign := &rpc.DepartmentAssignRequest{Board: &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10},
		Members: []*rpc.WorkloadRef{{Id: second, Revision: 1}}, Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "a"}}
	if _, err = client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	decision = &rpc.ChangeDecideRequest{Id: stale.Id, Approve: true}
	if _, err := decide("reviewer"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale move: %v", err)
	}
	decision.Approve, decision.Decision = false, "Назначения изменились"
	if _, err := decide("reviewer"); err != nil {
		t.Fatal(err)
	}
	assign.Members[0].Revision = 2
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err = client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: second, Revision: 3}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v %v", pub, err)
	}
	move.Revision = pub.Msg.Events[0].Revision
	req = create("head")
	decision = &rpc.ChangeDecideRequest{Id: req.Id, Approve: true}
	if r, err := decide("reviewer"); err != nil || r.Change.GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("published move: %v %v", r, err)
	}
	b = board()
	if len(b.PublishedEvents) != 1 || b.PublishedEvents[0].Details.GetStartMinute() != 750 || b.PublishedEvents[0].Details.RoomId != "a" || b.PublishedEvents[0].Details.InstructorId != "teacher" {
		t.Fatalf("published event: %v", b.PublishedEvents)
	}
	res, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, as("scheduler")))
	if err != nil || res.Msg.Items[0].DraftHours != 2 || res.Msg.Items[0].PublishedHours != 2 {
		t.Fatalf("workload: %v %v", res, err)
	}
	migrations := testMigrations(t, db)
	if _, err := migrations.Down(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(queue("head", plannerDepartment, 5), func(c *pb.Change) bool {
		return c.Id == approved.Change.Id && slices.Equal(c.SeriesDates, dates)
	}) {
		t.Fatal("original and remaining dates were not restored for the legacy request")
	}
}

func TestSubjectTransferAndLegacyWorkload(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	office, admin := as("scheduler"), as("admin")
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	if _, err := client.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: &rpc.Faculty{Id: "faculty", Name: "Факультет"}}, admin)); err != nil {
		t.Fatal(err)
	}
	plan := &rpc.CoursePlan{Id: "plan", FacultyId: "faculty", TermId: item.TermId, Course: 3, DateFrom: item.DateFrom, DateTo: item.DateTo, Groups: []string{"301"},
		Calendar:    []*rpc.CoursePeriod{{Type: enums.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: item.DateFrom, DateTo: item.DateTo}},
		Disciplines: []*rpc.CourseDiscipline{{Id: "line", SubjectId: item.SubjectId, InstructorId: "teacher", Type: item.Type, PlannedHours: 8, HoursPerClass: 2}}}
	saved, err := client.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin))
	if err != nil || saved.Msg.Plan.Disciplines[0].InstructorId != "teacher" {
		t.Fatal(saved, err)
	}
	direct := &rpc.WorkloadItem{TermId: item.TermId, SubjectId: item.SubjectId, Type: item.Type, Audiences: item.Audiences, PlannedHours: 4, HoursPerClass: 2,
		DateFrom: item.DateFrom, DateTo: item.DateTo, InstructorId: "student"}
	if _, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: direct}, office)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid legacy instructor: %v", err)
	}
	direct.InstructorId = "teacher"
	manual, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: direct}, office))
	if err != nil || manual.Msg.Item.InstructorId != direct.InstructorId {
		t.Fatal(manual, err)
	}
	work, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId,
		Lecture: &rpc.LectureWorkloadFilter{SubjectId: item.SubjectId, Date: item.DateFrom, InstructorId: "teacher"}}, office))
	if err != nil || len(work.Msg.Items) != 2 {
		t.Fatal(work, err)
	}
	for _, row := range work.Msg.Items {
		if row.InstructorId != "teacher" {
			t.Fatalf("unfiltered workload: %v", row)
		}
	}
	day := &rpc.WorkloadDay{WorkloadId: manual.Msg.Item.Id, Revision: manual.Msg.Item.Revision, Date: item.DateFrom, ExpectedAttendance: 20,
		Repeat: &rpc.WorkloadRepeat{DateTo: "2026-12-07", Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}}
	place, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{Day: day, RoomId: "a", StartMinute: 510, SelectedDates: []string{item.DateFrom, "2026-12-07"}, RequestId: "30000000-1000-4000-8000-000000000001"}, office))
	if err != nil {
		t.Fatal(err)
	}
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: place.Msg.EventId, Revision: 1}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 || pub.Msg.Events[0].Details.InstructorId != "teacher" {
		t.Fatal(pub, err)
	}
	ev := pub.Msg.Events[0]
	req, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{Type: enums.ChangeType_CHANGE_TYPE_MOVE, EventId: ev.Id, Revision: ev.Revision,
		Date: "2026-12-01", StartMinute: new(int32(510)), Reason: "Перенос"}, admin))
	if err != nil || req.Msg.Change == nil {
		t.Fatal(req, err)
	}
	if err := db.Exec("INSERT INTO event_rooms(event_id,room_id,seats) VALUES (?, 'a', 10), (?, 'b', 10)", ev.Id, ev.Id).Error; err != nil {
		t.Fatal(err)
	}
	untimed, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{TermId: item.TermId, SubjectId: item.SubjectId, Type: item.Type, Audiences: item.Audiences, DurationMinutes: 45}}, office))
	if err != nil {
		t.Fatal(err)
	}
	transfer := &rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Subjects: []*pb.Subject{{Id: item.SubjectId, Name: "Терапия", DepartmentId: foreign, ExpectedDepartmentId: new(plannerDepartment)}}}}
	for range 2 {
		if _, err := client.CatalogSave(ctx, signed(transfer, admin)); err != nil {
			t.Fatal(err)
		}
	}
	stale := &rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Subjects: []*pb.Subject{{Id: item.SubjectId, Name: "Терапия", DepartmentId: plannerDepartment, ExpectedDepartmentId: new(plannerDepartment)}}}}
	if _, err := client.CatalogSave(ctx, signed(stale, admin)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale subject edit: %v", err)
	}
	board := &rpc.DepartmentBoardFetchRequest{DepartmentId: foreign, TermId: item.TermId, MinBreak: 10}
	res, err := client.DepartmentBoardFetch(ctx, signed(board, as("foreign-head")))
	if err != nil || len(res.Msg.Lessons) != 2 || len(res.Msg.PublishedEvents) != 0 {
		t.Fatal(res, err)
	}
	var members []*rpc.WorkloadRef
	for _, lesson := range res.Msg.Lessons {
		for _, got := range lesson.Events {
			if got.Status != enums.EventStatus_EVENT_STATUS_DRAFT || got.Room != nil || got.Details.InstructorId != "" || len(got.RoomAllocations)+len(got.AssignedInstructors) != 0 {
				t.Fatal(got)
			}
			if got.SeriesId != "" {
				members = append(members, &rpc.WorkloadRef{Id: got.Id, Revision: got.Revision})
				if got.SeriesId != ev.SeriesId || got.Details.GetStartMinute() != 510 {
					t.Fatal(got)
				}
			}
		}
	}
	if len(members) != 2 || members[0].Id != ev.Id || members[0].Revision != ev.Revision+1 || members[1].Id != place.Msg.EventIds[1] || members[1].Revision != 2 {
		t.Fatalf("moved published and draft dates: %v", members)
	}
	old, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: item.TermId, MinBreak: 10}, as("head")))
	if err != nil || len(old.Msg.Lessons)+len(old.Msg.PublishedEvents) != 0 {
		t.Fatal(old, err)
	}
	public, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: day.Date, DateTo: day.Date}}, as("student")))
	if err != nil || len(public.Msg.Events) != 0 {
		t.Fatal(public, err)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: ev.Id}, admin))
	if err != nil || len(history.Msg.Changes) != 1 || history.Msg.Changes[0].Status != enums.ChangeStatus_CHANGE_STATUS_REJECTED {
		t.Fatal(history, err)
	}
	plans, err := client.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: item.TermId}, office))
	if err != nil || len(plans.Msg.Plans) != 1 || plans.Msg.Plans[0].Revision != saved.Msg.Plan.Revision+1 || plans.Msg.Plans[0].Disciplines[0].DepartmentId != foreign {
		t.Fatal(plans, err)
	}
	rows, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId}, office))
	if err != nil || len(rows.Msg.Items) != 3 {
		t.Fatal(rows, err)
	}
	for _, row := range rows.Msg.Items {
		if row.DepartmentId != foreign || row.InstructorId != "" || row.PublishedHours != 0 {
			t.Fatal(row)
		}
		if row.Id == manual.Msg.Item.Id && row.DraftHours != 4 {
			t.Fatal(row)
		}
	}
	if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: "a"}}, office)); err != nil {
		t.Fatal(err)
	}
	if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: &rpc.DepartmentRoom{DepartmentId: foreign, RoomId: "a"}, Assigned: true}, office)); err != nil {
		t.Fatal(err)
	}
	members[0].Revision--
	assign := &rpc.DepartmentAssignRequest{Board: board, Members: members, Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "a"}}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("foreign-head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal(err)
	}
	assign.Members[0].Revision++
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("foreign-head"))); err != nil {
		t.Fatal(err)
	}
	if _, err := client.CatalogSave(ctx, signed(transfer, admin)); err != nil {
		t.Fatal(err)
	}
	got, err := storage.New(db).Event(ctx, ev.Id)
	if err != nil || got.Room.ID != "a" || got.Revision != ev.Revision+2 {
		t.Fatal(got, err)
	}
	unplaced := untimed.Msg.Events[0]
	unplaced.Details.Date = "2026-12-01"
	unplaced.Details.StartMinute = new(int32(750))
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Id: unplaced.Id, Revision: unplaced.Revision + 1, Details: unplaced.Details}, office)); err != nil {
		t.Fatal(err)
	}
}

func TestGroupWeekManualAttendance(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	item.Audiences[0].Subgroup = "unknown"
	saved, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: item}, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: saved.Msg.Item.Revision, DepartmentId: plannerDepartment, Date: item.DateFrom,
		Repeat: &rpc.WorkloadRepeat{DateTo: item.DateFrom, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}}
	preview := &rpc.GroupWeekFetchRequest{Day: day, Group: item.Audiences[0].Group, PreviewStart: new(int32(510))}
	place := &rpc.WorkloadPlaceRequest{Day: day, StartMinute: 510, SelectedDates: []string{day.Date}, RequestId: "30000000-1000-4000-8000-000000000002"}
	for _, n := range []int32{0, 15} {
		day.ExpectedAttendance = n
		res, err := client.GroupWeekFetch(ctx, signed(preview, as("scheduler")))
		if err != nil || len(res.Msg.Days) != 1 || (res.Msg.Days[0].Slots[0].Blocker != "") != (n == 0) {
			t.Fatal(res, err)
		}
		_, err = client.WorkloadPlace(ctx, signed(place, as("scheduler")))
		if (n == 0 && connect.CodeOf(err) != connect.CodeFailedPrecondition) || (n != 0 && err != nil) {
			t.Fatal(err)
		}
	}
	board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: item.TermId, MinBreak: 10}, as("head")))
	if err != nil || len(board.Msg.Lessons) != 1 || board.Msg.Lessons[0].Events[0].Details.ExpectedAttendance != 15 {
		t.Fatal(board, err)
	}
}
