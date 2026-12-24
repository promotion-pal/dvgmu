package grpc_test

import (
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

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
	if err := saveRoom(foreign, true); err != nil {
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

func TestSharedRoomAvailableToBothDepartments(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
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
		rooms, err := store.AssignedRooms(ctx, dep)
		if err != nil || len(rooms) != 1 || rooms[0].ID != "room" {
			t.Fatalf("shared room missing for %d: %v, %v", dep, rooms, err)
		}
	}
	links, err := svc.DepartmentRooms(ctx)
	if err != nil || len(links) != 2 {
		t.Fatalf("office cannot resolve old assignments: %v, %v", links, err)
	}
	if err := svc.ReplaceDepartmentRoom(ctx, &rpc.DepartmentRoomReplaceRequest{RoomId: "room", DepartmentId: plannerDepartment, ExpectedDepartmentIds: []int32{foreign, plannerDepartment}}); err != nil {
		t.Fatal(err)
	}
	rooms, err := store.AssignedRooms(ctx, plannerDepartment)
	if err != nil || len(rooms) != 1 || rooms[0].ID != "room" {
		t.Fatalf("resolved room: %v, %v", rooms, err)
	}
}

func TestSubjectTransferAndLegacyWorkload(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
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

func TestHeadRoomSelection(t *testing.T) {
	ctx := t.Context()
	client, as, _ := plannerFixture(t)
	foreign := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	pending := func(user string, dep int32) bool {
		t.Helper()
		res, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, CapabilitiesOnly: true}, as(user)))
		if err != nil {
			t.Fatal(err)
		}
		return slices.Contains(res.Msg.PendingRoomDepartments, dep)
	}
	for _, user := range []string{"teacher", "head-colleague", "scheduler", "admin", "foreign-head", "student"} {
		if pending(user, plannerDepartment) {
			t.Fatalf("prompt for %s", user)
		}
		if _, err := client.MyRoomsFetch(ctx, signed(&rpc.MyRoomsFetchRequest{DepartmentId: plannerDepartment}, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s read: %v", user, err)
		}
		if _, err := client.MyRoomsSave(ctx, signed(&rpc.MyRoomsSaveRequest{DepartmentId: plannerDepartment}, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s save: %v", user, err)
		}
	}
	fetch := func() *rpc.TeachingRoom {
		t.Helper()
		res, err := client.MyRoomsFetch(ctx, signed(&rpc.MyRoomsFetchRequest{DepartmentId: foreign}, as("foreign-head")))
		if err != nil || len(res.Msg.Rooms) != 2 || res.Msg.Rooms[0].Site != "Корпус" {
			t.Fatal(res, err)
		}
		return res.Msg.Rooms[0]
	}
	if !pending("head", plannerDepartment) || !pending("foreign-head", foreign) {
		t.Fatal("missing initial prompt")
	}
	room := fetch()
	change := &rpc.TeachingRoomChange{RoomId: room.Id, ExpectedRevision: room.Revision, Assigned: true, Capacity: new(int32(52))}
	save := func() error {
		_, err := client.MyRoomsSave(ctx, signed(&rpc.MyRoomsSaveRequest{DepartmentId: foreign, Changes: []*rpc.TeachingRoomChange{change}}, as("foreign-head")))
		return err
	}
	if err := save(); err != nil {
		t.Fatal(err)
	}
	if pending("foreign-head", foreign) || !pending("head", plannerDepartment) {
		t.Fatal("review must be personal")
	}
	if err := save(); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("stale capacity: %v", err)
	}
	room = fetch()
	if len(room.DepartmentIds) != 2 || room.Capacity != 52 {
		t.Fatal(room)
	}
	for _, item := range []struct {
		user string
		dep  int32
	}{{"head", plannerDepartment}, {"foreign-head", foreign}} {
		board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{DepartmentId: item.dep, TermId: "term", MinBreak: 10}, as(item.user)))
		if err != nil || len(board.Msg.Rooms) == 0 || board.Msg.Rooms[0].Capacity != 52 {
			t.Fatal(board, err)
		}
	}
	change.ExpectedRevision = room.Revision
	change.Assigned = false
	if err := save(); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("capacity on unassigned: %v", err)
	}
	change.Capacity = nil
	if err := save(); err != nil {
		t.Fatal(err)
	}
	if got := fetch(); !slices.Equal(got.DepartmentIds, []int32{plannerDepartment}) || got.Capacity != 52 {
		t.Fatal(got)
	}
	if _, err := client.MyRoomsSave(ctx, signed(&rpc.MyRoomsSaveRequest{DepartmentId: plannerDepartment}, as("head"))); err != nil || pending("head", plannerDepartment) {
		t.Fatal("unchanged review", err)
	}
}
