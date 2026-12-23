package grpc_test

import (
	"context"
	"crypto/rand"
	"fmt"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/storage"
	mdm "fesmu/contract/mdm/enum"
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
	return plannerFixtureWithDB(t, testDatabase(t), directory)
}

func plannerFixtureWithDB(t *testing.T, db *gorm.DB, directory testDirectory) (serviceconnect.SchedulaServiceClient, func(string) map[string]string, *rpc.WorkloadItem) {
	t.Helper()
	ctx := t.Context()
	token := rand.Text()
	client, _ := startScheduleServer(t, db, directory, token)
	as := headersFor(token)
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Декабрь", DateFrom: "2026-11-30", DateTo: "2026-12-26"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Терапия"}},
		Sites:    []*pb.Site{{Id: "site", Name: "Корпус", Address: "Учебная"}},
		Rooms:    []*pb.Room{{Id: "a", Name: "Ауд. 101", Site: &pb.Site{Id: "site"}, Capacity: 40, ClosesAt: 1335}, {Id: "b", Name: "Ауд. 102", Site: &pb.Site{Id: "site"}, Capacity: 40, ClosesAt: 1335}},
		Bookings: []*pb.Booking{{Id: "last", Title: "Бронь", RoomId: "b", Date: "2026-12-21", StartMinute: 615, DurationMinutes: 45}},
	}}, as("admin"))); err != nil {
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
	db := testDatabase(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	board := &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10}
	caps, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{CapabilitiesOnly: true}, as("head")))
	if err != nil || !slices.Equal(caps.Msg.AssignmentDepartments, []int32{plannerDepartment}) || caps.Msg.CanEdit || caps.Msg.CanPublish {
		t.Fatalf("head capabilities: %v %v", caps, err)
	}
	meta := &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, MinBreak: 10, TermsOnly: true}
	terms, err := client.DepartmentBoardFetch(ctx, signed(meta, as("head")))
	if err != nil || len(terms.Msg.Terms) != 1 || len(terms.Msg.Instructors) != 0 {
		t.Fatalf("department terms only: %v, %v", terms, err)
	}
	if _, err := client.DepartmentBoardFetch(ctx, signed(meta, as("foreign-head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("foreign department terms: %v", err)
	}
	meta.TermsOnly = false
	legacyMeta, err := client.DepartmentBoardFetch(ctx, signed(meta, as("head")))
	if err != nil || len(legacyMeta.Msg.Terms) != 1 || len(legacyMeta.Msg.Instructors) == 0 {
		t.Fatalf("legacy department bootstrap: %v, %v", legacyMeta, err)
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
	lean, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{
		DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10, OmitOccupied: true,
	}, as("head")))
	if err != nil || len(lean.Msg.Lessons) != 2 || len(lean.Msg.Lessons[0].Rooms) == 0 || len(lean.Msg.Occupied) != 0 {
		t.Fatalf("lean department list: %v, %v", lean, err)
	}
	focus := &rpc.DepartmentBoardFetchRequest{
		DepartmentId: plannerDepartment, TermId: "term", MinBreak: 15, LessonId: placed.Msg.EventId,
	}
	details, err := client.DepartmentBoardFetch(ctx, signed(focus, as("head")))
	if err != nil || len(details.Msg.Lessons) != 1 || len(details.Msg.Lessons[0].Events) != 2 ||
		len(details.Msg.Lessons[0].Rooms) != 2 || len(details.Msg.Occupied) == 0 ||
		slices.ContainsFunc(details.Msg.Occupied, func(b *rpc.BusyInterval) bool { return !slices.Contains(mon.Dates, b.Date) }) {
		t.Fatalf("selected series details and occupancy: %v, %v", details, err)
	}
	focus.LessonId = details.Msg.Lessons[0].Events[0].SeriesId
	details, err = client.DepartmentBoardFetch(ctx, signed(focus, as("head")))
	if err != nil || len(details.Msg.Lessons) != 1 || details.Msg.Lessons[0].Events[0].SeriesId != focus.LessonId {
		t.Fatalf("department board by series id: %v, %v", details, err)
	}
	focus.DepartmentId = int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	foreign, err := client.DepartmentBoardFetch(ctx, signed(focus, as("foreign-head")))
	if err != nil || len(foreign.Msg.Lessons) != 0 || len(foreign.Msg.Occupied) != 0 {
		t.Fatalf("series from another department: %v, %v", foreign, err)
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
	assign.Preview = true
	if err := storage.New(db).Write(ctx, func(_ *storage.Storage) error {
		previewCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		result, err := client.DepartmentAssign(previewCtx, signed(assign, as("head")))
		if err == nil && result.Msg.Blocker != "" {
			t.Errorf("available assignment was blocked in preview: %v", result.Msg)
		}
		return err
	}); err != nil {
		t.Fatal("preview waited for the schedule writer:", err)
	}
	assign.Preview = false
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
	first, secondEvent := pub.Msg.Events[0], pub.Msg.Events[1]
	cancel := &rpc.EventCancelRequest{EventId: first.Id, Revision: first.Revision, Reason: "Снятие из шахматки"}
	if _, err := client.EventCancel(ctx, signed(cancel, as("scheduler"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("scheduler cancelled a published lesson: %v", err)
	}
	if _, err := client.EventCancel(ctx, signed(cancel, as("publisher"))); err != nil {
		t.Fatal(err)
	}
	balance(0, 2)
	day.Repeat.Recurrence = enums.Recurrence_RECURRENCE_EVEN
	if events := grid().Events; len(events) != 1 || events[0].Id != secondEvent.Id {
		t.Fatalf("grid after cancelling one date: %v", events)
	}
}

func TestGroupWeekForAllSelectedGroups(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	office := as("scheduler")
	second, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
		TermId: item.TermId, SubjectId: item.SubjectId, DepartmentId: item.DepartmentId, Type: item.Type,
		Audiences: []*pb.Audience{{Group: "402", Course: 4}}, PlannedHours: 8, HoursPerClass: 2, DateFrom: item.DateFrom, DateTo: item.DateTo,
	}}, office))
	if err != nil {
		t.Fatal(err)
	}
	monday, tuesday := item.DateFrom, "2026-12-01"
	firstGroup, secondGroup := item.Audiences[0], second.Msg.Item.Audiences[0]
	book := func(date string, start int32, audiences ...*pb.Audience) string {
		t.Helper()
		res, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: item.TermId, SubjectId: item.SubjectId, Type: item.Type, Audiences: audiences,
			Date: date, StartMinute: &start, DurationMinutes: 45, RoomId: "a", InstructorId: "teacher",
		}}, office))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Events[0].Id
	}
	first := book(monday, 730, firstGroup)
	other := book(monday, 540, secondGroup)
	joint := book(tuesday, 840, firstGroup, secondGroup)
	req := &rpc.GroupWeekFetchRequest{Day: &rpc.WorkloadDay{
		WorkloadId: item.Id, Revision: item.Revision, AdditionalWorkloads: []*rpc.WorkloadRef{{Id: second.Msg.Item.Id, Revision: second.Msg.Item.Revision}},
		DepartmentId: item.DepartmentId, Date: monday, Repeat: &rpc.WorkloadRepeat{DateTo: tuesday, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY},
	}, AllowPartial: true}
	fetch := func() []*rpc.GroupDay {
		t.Helper()
		res, err := client.GroupWeekFetch(ctx, signed(req, office))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Days
	}
	days := fetch()
	mon, tue := days[0], days[1]
	if len(mon.Events) != 2 || mon.Events[0].Id != other || mon.Events[1].Id != first || len(tue.Events) != 1 || tue.Events[0].Id != joint {
		t.Fatalf("individual and shared events in the combined grid: %v, %v", mon.Events, tue.Events)
	}
	for _, start := range []int32{510, 640, 770, 885, 995} {
		if !slices.ContainsFunc(mon.Slots, func(s *rpc.GroupSlot) bool { return s.Start == start }) {
			t.Fatalf("missing timetable start: %d", start)
		}
	}
	for _, start := range []int32{540, 585, 730, 775} {
		if !slices.ContainsFunc(mon.Slots, func(s *rpc.GroupSlot) bool { return s.Start == start && s.Blocker != "" }) {
			t.Fatalf("missing blocked start at an event boundary: %d", start)
		}
	}
	if mon.GetBestStart() != 607 || !slices.ContainsFunc(mon.Slots, func(s *rpc.GroupSlot) bool { return s.Start == 620 && s.Idle == 35 && s.AvailableCount == 1 }) {
		t.Fatalf("expected a balanced start at 607 and a longer gap at 620: %v", mon)
	}
	req.PreviewStart = new(int32(620))
	preview := fetch()[0].Slots[0]
	if preview.Blocker != "" || preview.Idle != 35 || len(preview.Gaps) != 2 || preview.Gaps[0].GetAfter() != 10 || preview.Gaps[1].GetBefore() != 35 {
		t.Fatalf("combined preview: %v", preview)
	}
	req.PreviewStart, req.Group = nil, firstGroup.Group
	mon = fetch()[0]
	if len(mon.Events) != 1 || mon.Events[0].Id != first || mon.GetBestStart() != 620 {
		t.Fatalf("explicit single-group view: %v", mon)
	}
	req.Group = "not-in-workload"
	if _, err := client.GroupWeekFetch(ctx, signed(req, office)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accepted a group outside the workload: %v", err)
	}
	nextMonday := "2026-12-07"
	book(nextMonday, 540, firstGroup)
	req.Group, req.PreviewStart, req.Day.Repeat.DateTo = "", new(int32(540)), nextMonday
	preview = fetch()[0].Slots[0]
	if preview.Blocker == "" || preview.AvailableCount != 0 || preview.DateBlockers[monday] == "" || preview.DateBlockers[nextMonday] == "" {
		t.Fatalf("each group is free on a different Monday, no shared dates: %v", preview)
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
	first, second := board.Msg.Lessons[0].Events[0], board.Msg.Lessons[0].Events[1]
	remove := &rpc.WorkloadUnplaceRequest{EventId: second.Id, Revision: second.Revision, AllowUnlinkedDraft: true}
	if _, err := client.WorkloadUnplace(ctx, signed(remove, office)); err != nil {
		t.Fatal(err)
	}
	grid, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{Day: day, Group: "301"}, office))
	if err != nil || grid.Msg.GetRemainingHours() != 6 || len(grid.Msg.Days[0].Events) != 1 || grid.Msg.Days[0].Events[0].Id != first.Id {
		t.Fatalf("grid after unplacing one date: %v %v", grid, err)
	}
}

func TestGridUnplaceStandaloneDraft(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	office := as("scheduler")
	saved, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: item.TermId, SubjectId: item.SubjectId, Type: item.Type, Audiences: item.Audiences,
		Date: item.DateFrom, StartMinute: new(int32(510)), DurationMinutes: 100, RoomId: "a", InstructorId: "teacher",
	}}, office))
	if err != nil {
		t.Fatal(err)
	}
	event := saved.Msg.Events[0]
	request := &rpc.GroupWeekFetchRequest{Group: "301", Day: &rpc.WorkloadDay{
		WorkloadId: item.Id, Revision: item.Revision, DepartmentId: item.DepartmentId, Date: item.DateFrom,
		Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY},
	}}
	grid, err := client.GroupWeekFetch(ctx, signed(request, office))
	if err != nil || len(grid.Msg.Days[0].Events) != 1 || grid.Msg.Days[0].Events[0].Id != event.Id {
		t.Fatalf("standalone draft in grid: %v %v", grid, err)
	}
	remove := &rpc.WorkloadUnplaceRequest{EventId: event.Id, Revision: event.Revision, AllowUnlinkedDraft: true}
	if _, err := client.WorkloadUnplace(ctx, signed(remove, as("head"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("department unplaced a standalone draft: %v", err)
	}
	remove.Revision++
	if _, err := client.WorkloadUnplace(ctx, signed(remove, office)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("standalone draft removed with a stale revision: %v", err)
	}
	remove.Revision = event.Revision
	for range 2 {
		if _, err := client.WorkloadUnplace(ctx, signed(remove, office)); err != nil {
			t.Fatal(err)
		}
	}
	grid, err = client.GroupWeekFetch(ctx, signed(request, office))
	if err != nil || grid.Msg.GetRemainingHours() != item.PlannedHours || len(grid.Msg.Days[0].Events) != 0 {
		t.Fatalf("grid after unplacing a standalone draft: %v %v", grid, err)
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

func TestGroupPlacementTeachingHours(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: item.DateFrom, DepartmentId: plannerDepartment,
		Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}}
	for _, start := range []int32{419, 1221, 420, 1220} {
		grid, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{
			Day: day, Group: "301", PreviewStart: &start, AllowPartial: true,
		}, as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		slot := grid.Msg.Days[0].Slots[0]
		valid := start == 420 || start == 1220
		if (slot.Blocker == "") != valid {
			t.Fatalf("preview at %d: %v", start, slot)
		}
		res, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day: day, StartMinute: start, SelectedDates: []string{item.DateFrom},
			RequestId: fmt.Sprintf("12345678-1000-4000-8000-%012d", start),
		}, as("scheduler")))
		if valid && (err != nil || len(res.Msg.EventIds) != 1) || !valid && connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("placement at %d: %v, %v", start, res, err)
		}
	}
}
