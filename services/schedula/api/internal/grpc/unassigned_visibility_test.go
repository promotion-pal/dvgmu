package grpc_test

import (
	"context"
	"crypto/rand"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"

	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdm "fesmu/contract/mdm/service"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"fesmu/contract/schedula/service/serviceconnect"
)

type visibilityDirectory struct{ testDirectory }

func (d visibilityDirectory) UserFetchByUUID(ctx context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	resp, err := d.testDirectory.UserFetchByUUID(ctx, req)
	if err == nil && req.Msg.Uuid == "scheduler-2" {
		resp.Msg.EffectivePermissions = append(resp.Msg.EffectivePermissions, "schedule_publication.post")
	}
	return resp, err
}

func (d visibilityDirectory) UserDirectoryFetch(ctx context.Context, req *connect.Request[mdm.UserDirectoryFetchRequest]) (*connect.Response[mdm.UserDirectoryFetchResponse], error) {
	resp, err := d.testDirectory.UserDirectoryFetch(ctx, req)
	if err == nil && req.Msg.ProfileKind == "student" && slices.Equal(req.Msg.UserUuids, []string{"student-2"}) {
		resp.Msg.Users[0].Students[0].Group = "402"
	}
	return resp, err
}

func TestUnassignedVisibility(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	store := storage.New(db)
	users, profiles := startTestDirectory(t, visibilityDirectory{})
	svc := service.New(store, time.UTC, grpc.Students(profiles), "term")
	token := rand.Text()
	client, _ := startTestRPC(t, svc, token, users, profiles)
	as := headersFor(token)
	office := as("scheduler-2")
	catalog := baseTestCatalog()
	start := time.Date(time.Now().UTC().Year(), time.September, 1, 0, 0, 0, 0, time.UTC)
	catalog.Terms[0].DateFrom, catalog.Terms[0].DateTo = start.Format(time.DateOnly), start.AddDate(0, 4, 0).Format(time.DateOnly)
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	monday := start.AddDate(0, 0, 7+int(time.Monday-start.Weekday()))
	date := monday.Format(time.DateOnly)
	filter := &pb.ScheduleFilter{DateFrom: date, DateTo: date}
	place := func(kind enums.EventType, minute int32, audiences ...*pb.Audience) string {
		t.Helper()
		work, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: kind, Audiences: audiences,
			PlannedHours: 4, HoursPerClass: 2,
		}}, office))
		if err != nil {
			t.Fatal(err)
		}
		day := &rpc.WorkloadDay{
			WorkloadId: work.Msg.Item.Id, Revision: work.Msg.Item.Revision, Date: date, DepartmentId: plannerDepartment,
			Repeat: &rpc.WorkloadRepeat{DateTo: date, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY},
		}
		grid, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{
			Day: day, Group: "301", AllowPartial: true, PreviewStart: &minute,
		}, office))
		if err != nil || len(grid.Msg.Days) != 1 || len(grid.Msg.Days[0].Slots) != 1 || grid.Msg.Days[0].Slots[0].AvailableCount != 1 {
			t.Fatalf("preview %v: %v, %v", kind, grid, err)
		}
		placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day: day, StartMinute: minute, SelectedDates: []string{date}, RequestId: fmt.Sprintf("12345678-1000-4000-8000-%012d", minute),
		}, office))
		if err != nil || len(placed.Msg.EventIds) != 1 {
			t.Fatalf("place %v: %v, %v", kind, placed, err)
		}
		return placed.Msg.EventId
	}
	a, b := &pb.Audience{Group: "301", Course: 3}, &pb.Audience{Group: "402", Course: 4}
	exam := place(enums.EventType_EVENT_TYPE_EXAM, 510, a, b)
	test := place(enums.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST, 730, a)
	undated, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_LECTURE, Audiences: []*pb.Audience{a},
	}}, office))
	if err != nil {
		t.Fatal(err)
	}
	fetch := &rpc.UnassignedVisibilityFetchRequest{TermId: "term"}
	showA := &rpc.UnassignedVisibilityChange{EventId: exam, Group: a.Group, Revision: 1, Visible: true}
	showB := &rpc.UnassignedVisibilityChange{EventId: exam, Group: b.Group, Revision: 1, Visible: true}
	showTest := &rpc.UnassignedVisibilityChange{EventId: test, Group: a.Group, Revision: 1, Visible: true}
	for _, user := range []string{"student", "teacher", "head", "tester", "staff", "plan-reader", "scheduler", "publisher"} {
		if _, err := client.UnassignedVisibilityFetch(ctx, signed(fetch, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("fetch as %s: %v", user, err)
		}
		if _, err := client.UnassignedVisibilityUpdate(ctx, signed(&rpc.UnassignedVisibilityUpdateRequest{
			TermId: "term", Changes: []*rpc.UnassignedVisibilityChange{showA},
		}, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("update as %s: %v", user, err)
		}
	}
	rows, err := client.UnassignedVisibilityFetch(ctx, signed(fetch, office))
	if err != nil || len(rows.Msg.Rows) != 3 {
		t.Fatalf("expected two exam groups and one test: %v, %v", rows, err)
	}
	for _, row := range rows.Msg.Rows {
		if row.Date != date || row.SubjectName != catalog.Subjects[0].Name || row.Visible || row.Revision != 1 {
			t.Fatalf("invalid initial row: %v", row)
		}
	}
	calendar := func(user string, req *rpc.ScheduleFetchRequest) *rpc.ScheduleFetchResponse {
		t.Helper()
		view, err := client.ScheduleFetch(ctx, signed(req, as(user)))
		if err != nil {
			t.Fatal(err)
		}
		return view.Msg
	}
	personal := func(user string, ids ...string) {
		t.Helper()
		home := calendar(user, &rpc.ScheduleFetchRequest{Personal: true, CheckPersonalLessons: true})
		if home.HasPersonalLessons != (len(ids) != 0) || len(home.Events) != 0 {
			t.Fatalf("home for %s, expected %v: %v", user, ids, home)
		}
		view := calendar(user, &rpc.ScheduleFetchRequest{Personal: true, Filter: filter})
		if len(view.Events) != len(ids) || len(view.Transfers) != 0 || len(view.GetArchiveLinks().GetEventIds()) != 0 {
			t.Fatalf("calendar for %s, expected %v: %v", user, ids, view)
		}
		for i, event := range view.Events {
			kind := enums.EventType_EVENT_TYPE_EXAM
			if ids[i] == test {
				kind = enums.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST
			}
			if event.Id != ids[i] || !event.UnassignedPreview || event.Status != enums.EventStatus_EVENT_STATUS_DRAFT || event.Details.Date != date ||
				event.Details.Type != kind || len(event.AssignedInstructors) != 0 || event.Room != nil || event.Subject.Name != catalog.Subjects[0].Name {
				t.Fatalf("unexpected personal lesson: %v", event)
			}
		}
	}
	update := func(changes ...*rpc.UnassignedVisibilityChange) {
		t.Helper()
		result, err := client.UnassignedVisibilityUpdate(ctx, signed(&rpc.UnassignedVisibilityUpdateRequest{TermId: "term", Changes: changes}, office))
		if err != nil || int(result.Msg.Updated) != len(changes) {
			t.Fatalf("apply %v: %v, %v", changes, result, err)
		}
	}
	for _, bad := range []*rpc.UnassignedVisibilityChange{
		{EventId: exam, Group: a.Group, Revision: 2, Visible: true},
		{EventId: exam, Group: "unknown", Revision: 1, Visible: true},
		{EventId: undated.Msg.Events[0].Id, Group: a.Group, Revision: 1, Visible: true},
	} {
		if _, err := client.UnassignedVisibilityUpdate(ctx, signed(&rpc.UnassignedVisibilityUpdateRequest{
			TermId: "term", Changes: []*rpc.UnassignedVisibilityChange{showTest, bad},
		}, office)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("invalid batch %v: %v", bad, err)
		}
	}
	personal("student")
	update(showA)
	personal("student", exam)
	personal("student-2")
	personal("teacher")
	view := calendar("student", &rpc.ScheduleFetchRequest{Filter: filter, IncludeDrafts: true, IncludeGroupOptions: true})
	if len(view.Events) != 1 || len(view.Events[0].Details.Audiences) != 1 || view.Events[0].Details.Audiences[0].Group != "301" || len(view.GroupOptions) != 0 {
		t.Fatalf("wrong audience or hidden draft metadata: %v", view)
	}
	for _, req := range []*rpc.ScheduleFetchRequest{
		{Filter: &pb.ScheduleFilter{DateFrom: date, DateTo: date, Group: b.Group}, Personal: true, IncludeDrafts: true},
		{Filter: &pb.ScheduleFilter{DateFrom: date, DateTo: date, Group: a.Group}, ByGroup: true, IncludeDrafts: true},
		{UpcomingMoves: true},
	} {
		view := calendar("student", req)
		if len(view.Events)+len(view.Transfers)+len(view.GroupOptions)+len(view.UpcomingMoves) != 0 {
			t.Fatalf("unexpected exposure for %v: %v", req, view)
		}
	}
	for _, feed := range []bool{false, true} {
		archive, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{
			Filter: &pb.ScheduleFilter{DateFrom: date, DateTo: date, Group: a.Group}, OmitFilterOptions: feed,
		}, as("")))
		if err != nil || len(archive.Msg.Events)+len(archive.Msg.Subjects)+len(archive.Msg.GetGroupOptions().GetGroups()) != 0 {
			t.Fatalf("archive / ICS: %v, %v", archive, err)
		}
	}
	if _, err := client.CalendarEventFetch(ctx, signed(&rpc.CalendarEventFetchRequest{EventId: exam}, as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student obtained draft details: %v", err)
	}
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: exam, Revision: 1}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 0 ||
		!slices.ContainsFunc(pub.Msg.Issues, func(i *pb.Issue) bool { return i.Type == enums.IssueType_ISSUE_TYPE_ROOM }) ||
		!slices.ContainsFunc(pub.Msg.Issues, func(i *pb.Issue) bool {
			return i.Message == "Не назначен преподаватель или наставник"
		}) {
		t.Fatalf("unassigned publication: %v, %v", pub, err)
	}
	conflict, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_CLASS, Audiences: []*pb.Audience{a},
		Date: date, StartMinute: new(int32(510)), DurationMinutes: 45, RoomId: "a214", InstructorId: "teacher", ExpectedAttendance: 20,
	}}, office))
	if err != nil {
		t.Fatal(err)
	}
	pub, err = client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: conflict.Msg.Events[0].Id, Revision: 1}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 0 || !slices.ContainsFunc(pub.Msg.Issues, func(i *pb.Issue) bool {
		return i.Type == enums.IssueType_ISSUE_TYPE_GROUP && i.GetConflictingEvent().GetId() == exam
	}) {
		t.Fatalf("missing conflict with visible exam: %v, %v", pub, err)
	}
	update(showB, showTest)
	personal("student-2", exam)
	personal("student", exam, test)
	showA.Visible = false
	update(showA)
	personal("student-2", exam)
	view = calendar("student", &rpc.ScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: date, DateTo: date, Group: a.Group}})
	if len(view.Events) != 1 || view.Events[0].Id != test {
		t.Fatalf("hiding one group affected other selections: %v", view)
	}
	showB.Visible = false
	update(showB)
	personal("student-2")
	personal("student", test)
	balance, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, office))
	if err != nil || len(balance.Msg.Items) != 2 {
		t.Fatalf("workload: %v, %v", balance, err)
	}
	for _, item := range balance.Msg.Items {
		if item.DraftHours != 2 || item.PublishedHours != 0 || item.PlannedHours != 4 {
			t.Fatalf("visibility changed workload: %v", item)
		}
	}
	if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{
		Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: "a214"}, Assigned: true,
	}, office)); err != nil {
		t.Fatal(err)
	}
	assign := &rpc.DepartmentAssignRequest{
		Board:    &rpc.DepartmentBoardFetchRequest{TermId: "term", DepartmentId: plannerDepartment, MinBreak: 10},
		Members:  []*rpc.WorkloadRef{{Id: test, Revision: 1}},
		Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "a214"},
	}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	personal("student")
	assign.Members[0].Revision++
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err := client.DepartmentAssign(ctx, signed(assign, as("head"))); err != nil {
		t.Fatal(err)
	}
	personal("student")
	personal("teacher")
	if event, err := store.Event(ctx, test); err != nil || event.Status != enums.EventStatus_EVENT_STATUS_DRAFT || event.Revision != 3 {
		t.Fatalf("draft after assignment: %+v, %v", event, err)
	}
	pub, err = client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: test, Revision: 3}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("ordinary publication: %v, %v", pub, err)
	}
	showA.Visible = true
	update(showA)
	showA.Visible = false
	update(showA)
	view = calendar("student", &rpc.ScheduleFetchRequest{Personal: true, Filter: filter})
	if len(view.Events) != 1 || view.Events[0].Id != test || view.Events[0].Status != enums.EventStatus_EVENT_STATUS_PUBLISHED ||
		view.Events[0].UnassignedPreview || view.Events[0].Details.RoomId != "a214" || view.Events[0].Details.InstructorId != "teacher" {
		t.Fatalf("visibility altered publication: %v", view)
	}
}

func TestUnassignedVisibilitySemester(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	admin := f.as("admin")
	year := &pb.Term{Id: "year", Name: "2027/28", DateFrom: "2027-09-01", DateTo: "2028-08-31", AcademicYear: 2027}
	if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Terms: []*pb.Term{year}}}, admin)); err != nil {
		t.Fatal(err)
	}
	const day = "2028-02-07"
	for i, group := range []string{"301", "402"} {
		faculty := &rpc.Faculty{Id: "faculty-" + group, Name: "Факультет " + group}
		if _, err := f.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: faculty}, admin)); err != nil {
			t.Fatal(err)
		}
		from, to := year.DateFrom, day
		if i == 1 {
			from, to = day, year.DateTo
		}
		plan := &rpc.CoursePlan{
			Id: "plan-" + group, TermId: year.Id, Semester: int32(i + 1), FacultyId: faculty.Id, Course: int32(i + 3), Groups: []string{group},
			DateFrom: from, DateTo: to, Calendar: []*rpc.CoursePeriod{{Type: enums.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: from, DateTo: to}},
			Disciplines: []*rpc.CourseDiscipline{{Id: "lecture", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_LECTURE, DepartmentId: plannerDepartment, PlannedHours: 2, HoursPerClass: 2}},
		}
		if _, err := f.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: plan}, admin)); err != nil {
			t.Fatal(err)
		}
	}
	work, err := f.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: year.Id}, admin))
	if err != nil || len(work.Msg.Items) != 2 {
		t.Fatalf("semester workload: %v, %v", work, err)
	}
	for _, item := range work.Msg.Items {
		if _, err := f.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day:           &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: day, DepartmentId: plannerDepartment, Repeat: &rpc.WorkloadRepeat{DateTo: day, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY}},
			SelectedDates: []string{day}, StartMinute: 510, RequestId: fmt.Sprintf("12345678-1000-4000-8000-%012d", item.Semester),
		}, admin)); err != nil {
			t.Fatal(err)
		}
	}
	for i, group := range []string{"301", "402"} {
		semester := int32(i + 1)
		query := &rpc.UnassignedVisibilityFetchRequest{TermId: year.Id, Semester: semester}
		rows, err := f.UnassignedVisibilityFetch(ctx, signed(query, admin))
		if err != nil || len(rows.Msg.Rows) != 1 {
			t.Fatalf("semester %d: %v, %v", semester, rows, err)
		}
		row := rows.Msg.Rows[0]
		if row.Date != day || row.Group != group || row.Course != int32(i+3) || row.FacultyName != "Факультет "+group || row.Visible {
			t.Fatalf("semester %d row: %v", semester, row)
		}
		edit := &rpc.UnassignedVisibilityUpdateRequest{TermId: year.Id, Semester: 3 - semester, Changes: []*rpc.UnassignedVisibilityChange{
			{EventId: row.EventId, Group: group, Revision: row.Revision, Visible: true},
		}}
		if _, err := f.UnassignedVisibilityUpdate(ctx, signed(edit, admin)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("wrong semester accepted: %v", err)
		}
		edit.Semester = semester
		if _, err := f.UnassignedVisibilityUpdate(ctx, signed(edit, admin)); err != nil {
			t.Fatal(err)
		}
		rows, err = f.UnassignedVisibilityFetch(ctx, signed(query, admin))
		if err != nil || len(rows.Msg.Rows) != 1 || !rows.Msg.Rows[0].Visible {
			t.Fatalf("semester %d selection not persisted: %v, %v", semester, rows, err)
		}
	}
}

func TestUnassignedVisibilityBulkJSON(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	users, profiles := startTestDirectory(t, visibilityDirectory{})
	token := rand.Text()
	svc := service.New(storage.New(db), time.UTC, grpc.Students(profiles))
	_, server := startTestRPC(t, svc, token, users, profiles)
	client := serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL, connect.WithProtoJSON())
	as := headersFor(token)
	catalog := baseTestCatalog()
	catalog.Terms[0].DateFrom, catalog.Terms[0].DateTo = "2099-09-01", "2099-12-31"
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	const total = 13000
	if err := db.Exec(`
		INSERT INTO events(id,revision,status,term_id,subject_id,type,audiences,date,start_minute,duration_minutes,author_id,created_at,updated_at)
		SELECT lpad(translate(i::text,'0189','ABCD'),26,'X'),1,1,'term','subject',2,
			jsonb_build_array(jsonb_build_object('Group','visibility-group-' || (i % 1000),'Course',3)),
			DATE '2099-09-07' + (i / 1000) * 7,510,100,'scheduler',now(),now()
		FROM generate_series(0, ?) i`, total-1).Error; err != nil {
		t.Fatal(err)
	}
	office := as("scheduler-2")
	fetch := func(visible bool) []*rpc.UnassignedVisibilityRow {
		t.Helper()
		rows, err := client.UnassignedVisibilityFetch(ctx, signed(&rpc.UnassignedVisibilityFetchRequest{TermId: "term"}, office))
		if err != nil || len(rows.Msg.Rows) != total {
			t.Fatalf("fetch %d rows: %v", total, err)
		}
		for _, row := range rows.Msg.Rows {
			if row.Visible != visible {
				t.Fatalf("expected visible=%t: %v", visible, row)
			}
		}
		return rows.Msg.Rows
	}
	rows := fetch(false)
	f := &lessonInbox{t: t, db: db, svc: svc}
	var recipients []string
	for i := range 1000 {
		recipients = append(recipients, fmt.Sprintf("visibility-group-%d", i))
	}
	dir := inboxDirectory{roster: func(_ context.Context, group string, _ int32) ([]string, error) {
		return []string{group}, nil
	}}
	for _, visible := range []bool{true, false} {
		req := &rpc.UnassignedVisibilityUpdateRequest{TermId: "term"}
		for _, row := range rows {
			req.Changes = append(req.Changes, &rpc.UnassignedVisibilityChange{EventId: row.EventId, Group: row.Group, Revision: row.Revision, Visible: visible})
		}
		if data, err := protojson.Marshal(req); err != nil || len(data) <= 1<<20 {
			t.Fatalf("expected JSON request over 1 MiB, got %d bytes: %v", len(data), err)
		}
		if visible {
			last := req.Changes[len(req.Changes)-1]
			last.Revision++
			if _, err := client.UnassignedVisibilityUpdate(ctx, signed(req, office)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("stale revision at the end of the batch: %v", err)
			}
			fetch(false)
			last.Revision--
		}
		result, err := client.UnassignedVisibilityUpdate(ctx, signed(req, office))
		if err != nil || result.Msg.Updated != total {
			t.Fatalf("set visible=%t: %v, %v", visible, result, err)
		}
		rows = fetch(visible)
		var jobs int64
		if err := db.Table("inbox_outbox").Count(&jobs).Error; err != nil || jobs != 1 {
			t.Fatalf("batch jobs: %d %v", jobs, err)
		}
		label := "Предварительное расписание"
		if !visible {
			label = "Снято"
		}
		got := f.deliver(dir, recipients...)
		for _, m := range got {
			checkPreviewAlert(t, m, "2099-09-07", label)
			if !strings.HasSuffix(m.CurrentSlot, "занятий 13") || m.ArchiveAt.AsTime().Format(time.DateOnly) != "2099-11-30" {
				t.Fatal(m)
			}
		}
		t.Logf("visible=%t rows=%d jobs=%d recipients=%d summary=%s", visible, total, jobs, len(got), got[recipients[0]].CurrentSlot)
	}
}
