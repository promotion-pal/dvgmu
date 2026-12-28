package grpc_test

import (
	"context"
	"crypto/rand"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	notify "fesmu/contract/notification/service"
	pb "fesmu/contract/schedula/entity"
	en "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func newPreviewInbox(t *testing.T) *lessonInbox {
	t.Helper()
	db := testDatabase(t)
	users, profiles := startTestDirectory(t, visibilityDirectory{})
	svc := service.New(storage.New(db), time.FixedZone("Vladivostok", 10*3600), grpc.Students(profiles))
	token := rand.Text()
	client, _ := startTestRPC(t, svc, token, users, profiles)
	f := &lessonInbox{SchedulaServiceClient: client, t: t, db: db, svc: svc, as: headersFor(token)}
	catalog := baseTestCatalog()
	catalog.Terms[0].DateFrom, catalog.Terms[0].DateTo = "2099-12-01", "2099-12-31"
	if _, err := f.CatalogSave(t.Context(), signed(&rpc.CatalogSaveRequest{Catalog: catalog}, f.as("admin"))); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO subgroup_memberships(student_id,"group",subgroup,date_from,date_to)
		VALUES ('student','301','1','2099-12-01','2099-12-31'),('former','301','1','2099-12-01','2099-12-10'),
		('other','301','2','2099-12-01','2099-12-31')`).Error; err != nil {
		t.Fatal(err)
	}
	f.dir.roster = func(_ context.Context, group string, course int32) ([]string, error) {
		if group == "402" && course == 4 {
			return []string{"student-2"}, nil
		}
		if group != "301" || course != 3 {
			t.Fatalf("wrong cohort: %s/%d", group, course)
		}
		return []string{"student", "former", "other"}, nil
	}
	return f
}

func (f *lessonInbox) savePreview(old *pb.Event, kind en.EventType, date string) *pb.Event {
	f.t.Helper()
	audiences := []*pb.Audience{{Group: "301", Course: 3, Subgroup: "1"}}
	if kind == en.EventType_EVENT_TYPE_EXAM {
		audiences = append(audiences, &pb.Audience{Group: "402", Course: 4})
	}
	saved, err := f.EventSave(f.t.Context(), signed(&rpc.EventSaveRequest{Id: old.GetId(), Revision: old.GetRevision(), Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: kind, Audiences: audiences, Date: date, StartMinute: new(int32(600)), DurationMinutes: 45,
	}}, f.as("scheduler-2")))
	if err != nil || len(saved.Msg.Events) != 1 {
		f.t.Fatalf("draft: %v %v", saved, err)
	}
	return saved.Msg.Events[0]
}

func (f *lessonInbox) showPreview(visible bool, lessons ...*pb.Event) {
	f.t.Helper()
	req := &rpc.UnassignedVisibilityUpdateRequest{TermId: "term"}
	for _, e := range lessons {
		req.Changes = append(req.Changes, &rpc.UnassignedVisibilityChange{EventId: e.Id, Revision: e.Revision, Group: "301", Visible: visible})
	}
	if _, err := f.UnassignedVisibilityUpdate(f.t.Context(), signed(req, f.as("scheduler-2"))); err != nil {
		f.t.Fatal(err)
	}
}

func (f *lessonInbox) checkPreview(user string, ids ...string) {
	f.t.Helper()
	req := &rpc.ScheduleFetchRequest{Personal: true, Filter: &pb.ScheduleFilter{DateFrom: "2099-12-07", DateTo: "2099-12-14"}}
	r, err := f.ScheduleFetch(f.t.Context(), signed(req, f.as(user)))
	if err != nil || len(r.Msg.Events) != len(ids) {
		f.t.Fatalf("calendar %s: %v %v", user, r, err)
	}
	for i, e := range r.Msg.Events {
		if e.Id != ids[i] || !e.UnassignedPreview || len(e.Details.Audiences) != 1 || e.Details.Audiences[0].Group != "301" {
			f.t.Fatal(e)
		}
	}
}

func checkPreviewAlert(t *testing.T, m *notify.PublishRequest, date, label string) {
	t.Helper()
	if m.TargetId != "day" || m.Period != date || !strings.Contains(m.CurrentSlot, label) || m.PreviousSlot != "" || m.ArchiveAt == nil {
		t.Fatal(m)
	}
}

func TestScheduleInboxPreviewBatchAndRetry(t *testing.T) {
	f := newPreviewInbox(t)
	exam := f.savePreview(nil, en.EventType_EVENT_TYPE_EXAM, "2099-12-10")
	test := f.savePreview(nil, en.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST, "2099-12-11")
	f.deliver(f.dir)
	f.showPreview(true, exam, test)
	f.checkPreview("student", exam.Id, test.Id)
	f.checkPreview("student-2")
	f.checkPreview("teacher")
	if err := f.db.Exec("UPDATE inbox_outbox SET retry_at=now()").Error; err != nil {
		t.Fatal(err)
	}
	sink := &inboxSink{fail: true}
	worker := f.worker(f.dir, sink)
	if ok, err := worker.Next(t.Context()); !ok || err == nil || len(sink.messages) != 1 {
		t.Fatalf("expected lost response: %v %v %v", ok, err, sink.messages)
	}
	got := f.deliver(f.dir, "student", "former")
	for id, m := range got {
		checkPreviewAlert(t, m, "2099-12-10", "Предварительное расписание")
		count, deadline := "занятий 2", "2099-12-11T00:45:00Z"
		if id == "former" {
			count, deadline = "занятий 1", "2099-12-10T00:45:00Z"
		}
		if !strings.Contains(m.CurrentSlot, count) || m.ArchiveAt.AsTime().Format(time.RFC3339) != deadline || m.EventKey != sink.messages[0].EventKey {
			t.Fatal(m)
		}
	}
	f.showPreview(true, exam, test)
	f.deliver(f.dir)
	f.showPreview(false, test)
	f.checkPreview("student", exam.Id)
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], "2099-12-11", "Снято")
	f.showPreview(false, test)
	f.deliver(f.dir)
}

func TestScheduleInboxPreviewRevision(t *testing.T) {
	f := newPreviewInbox(t)
	const kind = en.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST
	test := f.savePreview(nil, kind, "2099-12-11")
	f.showPreview(true, test)
	f.showPreview(false, test)
	f.deliver(f.dir)
	f.showPreview(true, test)
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], "2099-12-11", "Предварительное расписание")
	test = f.savePreview(test, kind, "2099-12-12")
	f.checkPreview("student")
	f.showPreview(true, test)
	f.checkPreview("student", test.Id)
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], "2099-12-12", "Изменено")
	f.deliver(f.dir)
}

func TestScheduleInboxPreviewHolidayAndRemoval(t *testing.T) {
	f := newPreviewInbox(t)
	ctx, admin := t.Context(), f.as("admin")
	const date = "2099-12-11"
	exam := f.savePreview(nil, en.EventType_EVENT_TYPE_EXAM, date)
	f.showPreview(true, exam)
	f.deliver(f.dir, "student")
	if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Holidays: []*pb.Holiday{{Date: date, Name: "Праздник"}},
	}}, admin)); err != nil {
		t.Fatal(err)
	}
	f.checkPreview("student")
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], date, "Снято")
	if _, err := f.HolidayDelete(ctx, signed(&rpc.HolidayDeleteRequest{TermId: "term", Date: date}, admin)); err != nil {
		t.Fatal(err)
	}
	f.checkPreview("student", exam.Id)
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], date, "Предварительное расписание")
	for range 2 {
		if _, err := f.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{
			EventId: exam.Id, Revision: exam.Revision, AllowUnlinkedDraft: true,
		}, f.as("scheduler-2"))); err != nil {
			t.Fatal(err)
		}
	}
	f.checkPreview("student")
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], date, "Снято")
}

func TestScheduleInboxPreviewHiddenDuringLookup(t *testing.T) {
	f := newPreviewInbox(t)
	exam := f.savePreview(nil, en.EventType_EVENT_TYPE_EXAM, "2099-12-11")
	f.showPreview(true, exam)
	dir := f.dir
	dir.roster = func(ctx context.Context, group string, course int32) ([]string, error) {
		f.showPreview(false, exam)
		return f.dir.Roster(ctx, group, course)
	}
	sink := &inboxSink{}
	worker := f.worker(dir, sink)
	if ok, err := worker.Next(t.Context()); !ok || err != nil || len(sink.messages) != 0 {
		t.Fatalf("stale preview: %v %v %v", ok, err, sink.messages)
	}
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], "2099-12-11", "Снято")
}

func (f *lessonInbox) openPreviewDraft(id string) *pb.Event {
	f.t.Helper()
	r, err := f.CalendarEventFetch(f.t.Context(), signed(&rpc.CalendarEventFetchRequest{EventId: id}, f.as("scheduler-2")))
	if err != nil || r.Msg.GetEvent().GetStatus() != en.EventStatus_EVENT_STATUS_DRAFT {
		f.t.Fatalf("open draft: %v %v", r, err)
	}
	return r.Msg.Event
}

func (f *lessonInbox) checkUnchangedPreview(before *pb.Event) {
	f.t.Helper()
	after := f.openPreviewDraft(before.Id)
	if after.Revision != before.Revision || !proto.Equal(after.Details, before.Details) {
		f.t.Fatalf("unchanged draft: %v -> %v", before, after)
	}
	f.checkPreview("student", before.Id)
	home, err := f.ScheduleFetch(f.t.Context(), signed(&rpc.ScheduleFetchRequest{Personal: true, CheckPersonalLessons: true}, f.as("student")))
	if err != nil || !home.Msg.HasPersonalLessons {
		f.t.Fatalf("preview missing from home: %v %v", home, err)
	}
	f.deliver(f.dir)
}

func TestScheduleInboxPreviewUnchangedSave(t *testing.T) {
	for _, kind := range []en.EventType{en.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST, en.EventType_EVENT_TYPE_EXAM} {
		t.Run(kind.String(), func(t *testing.T) {
			f := newPreviewInbox(t)
			e := f.savePreview(nil, kind, "2099-12-11")
			f.showPreview(true, e)
			f.deliver(f.dir, "student")
			before := f.openPreviewDraft(e.Id)
			req := &rpc.EventSaveRequest{Id: before.Id, Revision: before.Revision, Details: before.Details}
			for range 2 {
				r, err := f.EventSave(t.Context(), signed(req, f.as("scheduler-2")))
				if err != nil || len(r.Msg.Events) != 1 || r.Msg.Events[0].Revision != before.Revision {
					t.Fatalf("unchanged save: %v %v", r, err)
				}
			}
			req.Revision++
			if _, err := f.EventSave(t.Context(), signed(req, f.as("scheduler-2"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("wrong revision accepted for unchanged draft: %v", err)
			}
			f.checkUnchangedPreview(before)
		})
	}
}

func (f *lessonInbox) placePreviewSeries(dates ...string) []string {
	t := f.t
	t.Helper()
	ctx, office := t.Context(), f.as("scheduler-2")
	load, err := f.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: en.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST,
		Audiences: []*pb.Audience{{Group: "301", Course: 3, Subgroup: "1"}}, PlannedHours: 4, HoursPerClass: 2,
	}}, office))
	if err != nil {
		t.Fatal(err)
	}
	placed, err := f.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{WorkloadId: load.Msg.Item.Id, Revision: load.Msg.Item.Revision, DepartmentId: plannerDepartment, Date: dates[0],
			Repeat: &rpc.WorkloadRepeat{DateTo: dates[len(dates)-1], Weekday: 1, Recurrence: en.Recurrence_RECURRENCE_WEEKLY}},
		SelectedDates: dates, StartMinute: 730, RequestId: "12345678-1000-4000-8000-000000000730",
	}, office))
	if err != nil || len(placed.Msg.EventIds) != len(dates) {
		t.Fatalf("place: %v %v", placed, err)
	}
	return placed.Msg.EventIds
}

func TestScheduleInboxPreviewMixedSeries(t *testing.T) {
	f := newPreviewInbox(t)
	ctx, head := t.Context(), f.as("head")
	const first, second = "2099-12-07", "2099-12-14"
	ids := f.placePreviewSeries(first, second)
	teachers := &rpc.ResourceSelection{Ids: []string{"teacher"}}
	req := &rpc.DepartmentAssignRequest{
		Board:   &rpc.DepartmentBoardFetchRequest{TermId: "term", DepartmentId: plannerDepartment, MinBreak: 10, SelectedDates: []string{first}},
		Members: []*rpc.WorkloadRef{{Id: ids[0], Revision: 1}}, Resource: &rpc.DepartmentAssignRequest_Instructors{Instructors: teachers},
	}
	assign := func() {
		t.Helper()
		req.Preview, req.Confirmation = true, ""
		preview, err := f.DepartmentAssign(ctx, signed(req, head))
		if err != nil || preview.Msg.Blocker != "" {
			t.Fatalf("assignment preview: %v %v", preview, err)
		}
		req.Preview, req.Confirmation = false, preview.Msg.Confirmation
		if _, err := f.DepartmentAssign(ctx, signed(req, head)); err != nil {
			t.Fatal(err)
		}
	}
	assign()
	before := f.openPreviewDraft(ids[1])
	f.showPreview(true, before)
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], second, "Предварительное расписание")
	teachers.Ids = nil
	req.Board.SelectedDates = nil
	req.Members = []*rpc.WorkloadRef{{Id: ids[0], Revision: 2}, {Id: ids[1], Revision: before.Revision}}
	for _, ref := range req.Members {
		ref.Revision++
		if _, err := f.DepartmentAssign(ctx, signed(req, head)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("wrong revision accepted for %s: %v", ref.Id, err)
		}
		ref.Revision--
	}
	if e := f.openPreviewDraft(ids[0]); e.Revision != 2 || e.Details.InstructorId != "teacher" {
		t.Fatalf("invalid series update changed first date: %v", e)
	}
	assign()
	f.checkUnchangedPreview(before)
	req.Members[0].Revision++
	assign()
	if e := f.openPreviewDraft(ids[0]); e.Revision != 3 || e.Details.InstructorId != "" {
		t.Fatalf("teacher removal and repeat: %v", e)
	}
	f.checkUnchangedPreview(before)
}

func TestScheduleInboxPreviewAssignmentThenPublication(t *testing.T) {
	f := newPreviewInbox(t)
	ctx, office := t.Context(), f.as("scheduler-2")
	const date = "2099-12-14"
	if _, err := f.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{
		Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: "a214"}, Assigned: true,
	}, office)); err != nil {
		t.Fatal(err)
	}
	id := f.placePreviewSeries(date)[0]
	f.showPreview(true, &pb.Event{Id: id, Revision: 1})
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], date, "Предварительное расписание")
	assign := &rpc.DepartmentAssignRequest{
		Board:   &rpc.DepartmentBoardFetchRequest{TermId: "term", DepartmentId: plannerDepartment, MinBreak: 10},
		Members: []*rpc.WorkloadRef{{Id: id, Revision: 1}}, Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "a214"},
	}
	if _, err := f.DepartmentAssign(ctx, signed(assign, f.as("head"))); err != nil {
		t.Fatal(err)
	}
	f.checkPreview("student")
	checkPreviewAlert(t, f.deliver(f.dir, "student")["student"], date, "Снято")
	assign.Members[0].Revision++
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err := f.DepartmentAssign(ctx, signed(assign, f.as("head"))); err != nil {
		t.Fatal(err)
	}
	f.deliver(f.dir)
	pub, err := f.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: 3}, office))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v %v", pub, err)
	}
	for _, m := range f.deliver(f.dir, "student", "teacher") {
		checkPreviewAlert(t, m, date, "Опубликовано расписание")
	}
}

func TestScheduleInboxPreviewPublicationBeforeDelivery(t *testing.T) {
	f := newPreviewInbox(t)
	ctx, office := t.Context(), f.as("scheduler-2")
	const date = "2099-12-11"
	lesson := f.savePreview(nil, en.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST, date)
	f.showPreview(true, lesson)
	f.deliver(f.dir, "student")
	lesson.Details.RoomId, lesson.Details.InstructorId = "a214", "teacher"
	saved, err := f.EventSave(ctx, signed(&rpc.EventSaveRequest{
		Id: lesson.Id, Revision: lesson.Revision, Details: lesson.Details,
	}, office))
	if err != nil || len(saved.Msg.Events) != 1 {
		t.Fatalf("assign: %v %v", saved, err)
	}
	pub, err := f.EventPublish(ctx, signed(&rpc.EventPublishRequest{
		Id: lesson.Id, Revision: saved.Msg.Events[0].Revision,
	}, office))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v %v", pub, err)
	}
	for _, m := range f.deliver(f.dir, "student", "teacher") {
		checkPreviewAlert(t, m, date, "Опубликовано расписание")
	}
	f.deliver(f.dir)
}
