package grpc_test

import (
	"context"
	"crypto/rand"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	"fesmu/contract/inboxdelivery"
	mdm "fesmu/contract/mdm/enum"
	notify "fesmu/contract/notification/service"
	pb "fesmu/contract/schedula/entity"
	en "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"fesmu/contract/schedula/service/serviceconnect"
)

type lessonInbox struct {
	serviceconnect.SchedulaServiceClient
	t   *testing.T
	db  *gorm.DB
	svc *service.Service
	as  func(string) map[string]string
	dir inboxDirectory
}

func newLessonInbox(t *testing.T) *lessonInbox {
	t.Helper()
	db := testDatabase(t)
	users, profiles := startTestDirectory(t, testDirectory{sharedTeaching: true})
	svc := service.New(storage.New(db), time.FixedZone("Vladivostok", 10*3600), grpc.Students(profiles))
	token := rand.Text()
	client, _ := startTestRPC(t, svc, token, users, profiles)
	f := &lessonInbox{SchedulaServiceClient: client, t: t, db: db, svc: svc, as: headersFor(token)}
	catalog := baseTestCatalog()
	catalog.Terms[0].DateFrom, catalog.Terms[0].DateTo = "2099-12-01", "2099-12-31"
	catalog.Subjects[0].DepartmentId = plannerDepartment
	catalog.Rooms = append(catalog.Rooms, &pb.Room{Id: "b", Name: "Ауд. 102", Site: &pb.Site{Id: "main"}, Capacity: 40, OpensAt: 480, ClosesAt: 1140})
	if _, err := f.CatalogSave(t.Context(), signed(&rpc.CatalogSaveRequest{Catalog: catalog}, f.as("admin"))); err != nil {
		t.Fatal(err)
	}
	for _, room := range catalog.Rooms {
		if _, err := f.DepartmentRoomSave(t.Context(), signed(&rpc.DepartmentRoomSaveRequest{
			Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: room.Id}, Assigned: true,
		}, f.as("scheduler"))); err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Exec(`INSERT INTO subgroup_memberships(student_id,"group",subgroup,date_from,date_to)
		VALUES ('former','301','1','2099-12-01','2099-12-10'),('member','301','1','2099-12-01','2099-12-31'),
		('other','301','2','2099-12-01','2099-12-31')`).Error; err != nil {
		t.Fatal(err)
	}
	f.dir.roster = func(context.Context, string, int32) ([]string, error) {
		return []string{"former", "member", "other"}, nil
	}
	return f
}

func (f *lessonInbox) lesson(date, subgroup string, publish bool) *pb.Event {
	t := f.t
	t.Helper()
	saved, err := f.EventSave(t.Context(), signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: en.EventType_EVENT_TYPE_LAB, InstructorId: "teacher", RoomId: "a214",
		Audiences: []*pb.Audience{{Group: "301", Course: 3, Subgroup: subgroup}}, Date: date, StartMinute: new(int32(600)), DurationMinutes: 45,
	}}, f.as("scheduler")))
	if err != nil || len(saved.Msg.Events) != 1 {
		t.Fatalf("save: %v %v", saved, err)
	}
	e := saved.Msg.Events[0]
	if !publish {
		return e
	}
	pub, err := f.EventPublish(t.Context(), signed(&rpc.EventPublishRequest{Id: e.Id, Revision: e.Revision}, f.as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v %v", pub, err)
	}
	return pub.Msg.Events[0]
}

func (f *lessonInbox) cancel(e *pb.Event) {
	f.t.Helper()
	r, err := f.EventCancel(f.t.Context(), signed(&rpc.EventCancelRequest{EventId: e.Id, Revision: e.Revision, Reason: "private"}, f.as("publisher")))
	if err != nil || r.Msg.Event == nil {
		f.t.Fatalf("cancel: %v %v", r, err)
	}
}

func (f *lessonInbox) worker(dir service.AlertDirectory, sink *inboxSink) inboxdelivery.Worker {
	f.t.Helper()
	pool, err := f.db.DB()
	if err != nil {
		f.t.Fatal(err)
	}
	return inboxdelivery.Worker{Source: "schedula", Token: "local", DB: pool, Client: sink, Resolve: f.svc.ChangeAlerts(dir)}
}

func (f *lessonInbox) deliver(dir service.AlertDirectory, recipients ...string) map[string]*notify.PublishRequest {
	t := f.t
	t.Helper()
	if err := f.db.Exec("UPDATE inbox_outbox SET retry_at=now() WHERE retry_at>now()").Error; err != nil {
		t.Fatal(err)
	}
	sink := &inboxSink{}
	worker := f.worker(dir, sink)
	for {
		ok, err := worker.Next(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if !ok {
			break
		}
	}
	got := map[string]*notify.PublishRequest{}
	for _, m := range sink.messages {
		if strings.Contains(m.CurrentSlot+m.PreviousSlot, "private") || got[m.RecipientUuid] != nil {
			t.Fatalf("private or duplicate alert: %v", sink.messages)
		}
		got[m.RecipientUuid] = m
	}
	for _, id := range recipients {
		if got[id] == nil {
			t.Fatalf("expected one alert each for %v, got %v", recipients, sink.messages)
		}
	}
	if len(got) != len(recipients) {
		t.Fatalf("unexpected alerts: %v", sink.messages)
	}
	return got
}

func (f *lessonInbox) moveBeyondMembership() *pb.Event {
	t := f.t
	t.Helper()
	e := f.lesson("2099-12-07", "1", true)
	f.deliver(f.dir, "teacher", "former", "member")
	moved, err := f.EventMove(t.Context(), signed(&rpc.EventMoveRequest{
		EventId: e.Id, Revision: e.Revision, Date: "2099-12-11", RoomId: "a214", StartMinute: e.Details.StartMinute, Reason: "private",
	}, f.as("publisher")))
	if err != nil || moved.Msg.Event == nil {
		t.Fatalf("move: %v %v", moved, err)
	}
	return moved.Msg.Event
}

func TestScheduleInboxMoveAndCancelBeforeDelivery(t *testing.T) {
	f := newLessonInbox(t)
	moved := f.moveBeyondMembership()
	f.cancel(moved)
	got := f.deliver(f.dir, "teacher", "former", "member")
	if m := got["former"]; m.TargetId != "day" || m.Period != "2099-12-07" || strings.Contains(m.PreviousSlot+m.CurrentSlot, "11.12.2099") {
		t.Fatal(m)
	}
	for _, id := range []string{"teacher", "member"} {
		if m := got[id]; m.TargetId != "day" || m.Period != "2099-12-11" || !strings.Contains(m.CurrentSlot, "отменено") {
			t.Fatal(m)
		}
	}
	f.cancel(moved)
	f.deliver(f.dir)
}

func (f *lessonInbox) transferSubject() {
	f.t.Helper()
	subject := baseTestCatalog().Subjects[0]
	subject.DepartmentId, subject.ExpectedDepartmentId = int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY), new(plannerDepartment)
	if _, err := f.CatalogSave(f.t.Context(), signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Subjects: []*pb.Subject{subject}}}, f.as("admin"))); err != nil {
		f.t.Fatal(err)
	}
}

func checkWithdrawnLesson(t *testing.T, m *notify.PublishRequest, date string) {
	t.Helper()
	if m.TargetId != "day" || m.Period != date || !strings.Contains(m.CurrentSlot, "Снято") && !strings.Contains(m.CurrentSlot, "больше не входит") {
		t.Fatal(m)
	}
}

func TestScheduleInboxWithdrawalDuringMoveRetry(t *testing.T) {
	f := newLessonInbox(t)
	f.moveBeyondMembership()
	offline := f.dir
	unavailable := errors.New("roster unavailable")
	offline.roster = func(context.Context, string, int32) ([]string, error) { return nil, unavailable }
	sink := &inboxSink{}
	worker := f.worker(offline, sink)
	if ok, err := worker.Next(t.Context()); !ok || !errors.Is(err, unavailable) || len(sink.messages) != 0 {
		t.Fatalf("expected deferred move: %v %v %v", ok, err, sink.messages)
	}
	f.transferSubject()
	got := f.deliver(f.dir, "teacher", "former", "member")
	checkWithdrawnLesson(t, got["former"], "2099-12-07")
	if m := got["former"]; strings.Contains(m.PreviousSlot+m.CurrentSlot, "11.12.2099") {
		t.Fatal(m)
	}
	for _, id := range []string{"teacher", "member"} {
		if m := got[id]; m.TargetId != "day" || m.Period != "2099-12-11" || m.EventKey != got["member"].EventKey || !strings.Contains(m.CurrentSlot, "Снято") {
			t.Fatal(m)
		}
	}
}

func TestScheduleInboxWithdrawalAfterLostMoveResponse(t *testing.T) {
	f := newLessonInbox(t)
	f.moveBeyondMembership()
	sink := &inboxSink{fail: true}
	worker := f.worker(f.dir, sink)
	if ok, err := worker.Next(t.Context()); !ok || err == nil || len(sink.messages) != 1 {
		t.Fatalf("expected lost response: %v %v %v", ok, err, sink.messages)
	}
	first := sink.messages[0]
	checkWithdrawnLesson(t, first, "2099-12-07")
	if first.RecipientUuid != "former" || !strings.HasPrefix(first.EventKey, "change:") {
		t.Fatal(first)
	}
	f.transferSubject()
	got := f.deliver(f.dir, "former", "member", "teacher")
	checkWithdrawnLesson(t, got["former"], "2099-12-07")
	if got["former"].EventKey != first.EventKey {
		t.Fatalf("removal key changed: %s -> %s", first.EventKey, got["former"].EventKey)
	}
	for _, id := range []string{"member", "teacher"} {
		m := got[id]
		if !strings.HasPrefix(m.EventKey, "withdraw:") || m.EventKey != got["member"].EventKey ||
			m.TargetId != "day" || m.Period != "2099-12-11" || !strings.Contains(m.CurrentSlot, "Снято") {
			t.Fatal(m)
		}
	}
}

func TestScheduleInboxWithdrawalBatch(t *testing.T) {
	f := newLessonInbox(t)
	f.lesson("2099-12-04", "2", false)
	f.lesson("2099-12-07", "1", true)
	f.lesson("2099-12-11", "1", true)
	f.deliver(f.dir, "teacher", "former", "member")
	department := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	subject := &pb.Subject{Id: "subject", Name: "Внутренние болезни", DepartmentId: department, ExpectedDepartmentId: new(plannerDepartment)}
	rollback := errors.New("rollback transfer")
	err := storage.New(f.db).Write(t.Context(), func(tx *storage.Storage) error {
		ok, err := tx.ReassignSubject(t.Context(), models.Subject{ID: subject.Id, Name: subject.Name, DepartmentID: department}, subject.ExpectedDepartmentId, "")
		if err != nil {
			return err
		}
		if !ok {
			return errors.New("subject not reassigned")
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatal(err)
	}
	f.deliver(f.dir)
	f.transferSubject()
	var count int64
	if err := f.db.Table("inbox_outbox").Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("withdrawal batches: %d %v", count, err)
	}
	for _, m := range f.deliver(f.dir, "teacher", "former", "member") {
		if m.TargetId != "day" || m.Period != "2099-12-07" || m.PreviousSlot != "" || m.CurrentSlot == "" ||
			strings.Contains(m.CurrentSlot, subject.Name) || strings.Contains(m.CurrentSlot, "214") || strings.Contains(m.CurrentSlot, "teacher") {
			t.Fatal(m)
		}
	}
	f.transferSubject()
	f.deliver(f.dir)
}

type advancingReview struct {
	inboxDirectory
	approve func()
}

func (d advancingReview) Reviewers(_ context.Context, step models.ChangeReviewStep) ([]service.Actor, error) {
	if step.Stage == en.ChangeStage_CHANGE_STAGE_DEPARTMENT {
		d.approve()
	}
	return d.reviewers, nil
}

func (f *lessonInbox) requestMove() *pb.Change {
	t := f.t
	t.Helper()
	e := f.lesson("2099-12-07", "1", true)
	f.deliver(f.dir, "teacher", "former", "member")
	r, err := f.ChangeCreate(t.Context(), signed(&rpc.ChangeCreateRequest{
		Type: en.ChangeType_CHANGE_TYPE_MOVE, EventId: e.Id, Revision: e.Revision, Date: "2099-12-08", StartMinute: e.Details.StartMinute, Reason: "private",
	}, f.as("teacher")))
	if err != nil || r.Msg.GetChange().GetStage() != en.ChangeStage_CHANGE_STAGE_DEPARTMENT {
		t.Fatalf("request: %v %v", r, err)
	}
	return r.Msg.Change
}

func TestScheduleInboxReviewAdvancesDuringLookup(t *testing.T) {
	f := newLessonInbox(t)
	c := f.requestMove()
	f.dir.reviewers = []service.Actor{
		{ID: "second", CanReviewTransfers: true, Departments: []int32{plannerDepartment}},
		{ID: "dean", CanReviewTransfers: true, ReviewFaculties: []int32{10}},
	}
	got := f.deliver(advancingReview{inboxDirectory: f.dir, approve: func() {
		next, err := f.ChangeDecide(t.Context(), signed(&rpc.ChangeDecideRequest{Id: c.Id, ReviewStep: c.ReviewStep, Approve: true}, f.as("kafedra-reviewer")))
		if err != nil || next.Msg.GetChange().GetStage() != en.ChangeStage_CHANGE_STAGE_DEANERY {
			t.Fatalf("advance: %v %v", next, err)
		}
	}}, "dean")
	if got["dean"].EventKey != "review:"+c.Id+":1" {
		t.Fatal(got)
	}
}

type cancellingAuthor struct {
	inboxDirectory
	cancel func()
}

func (d cancellingAuthor) Author(_ context.Context, id string) (service.Actor, error) {
	d.cancel()
	return service.Actor{ID: id, Teacher: true}, nil
}

func TestScheduleInboxCancelDuringAuthorLookup(t *testing.T) {
	f := newLessonInbox(t)
	c := f.requestMove()
	for _, reviewer := range []string{"kafedra-reviewer", "deanery-reviewer", "reviewer"} {
		r, err := f.ChangeDecide(t.Context(), signed(&rpc.ChangeDecideRequest{Id: c.Id, ReviewStep: c.ReviewStep, Approve: true}, f.as(reviewer)))
		if err != nil || r.Msg.Change == nil {
			t.Fatalf("approve: %v %v", r, err)
		}
		c = r.Msg.Change
	}
	if c.Status != en.ChangeStatus_CHANGE_STATUS_APPROVED || c.After.GetDetails().GetDate() != "2099-12-08" {
		t.Fatal(c)
	}
	sink := &inboxSink{}
	worker := f.worker(cancellingAuthor{inboxDirectory: f.dir, cancel: func() { f.cancel(c.After) }}, sink)
	if ok, err := worker.Next(t.Context()); err != nil || !ok {
		t.Fatalf("approved change: %v %v", ok, err)
	}
	for _, m := range sink.messages {
		if m.RecipientUuid != "teacher" || m.TargetId != "requests" {
			t.Fatalf("stale move: %v", m)
		}
	}
	for _, m := range f.deliver(f.dir, "teacher", "former", "member") {
		if m.TargetId != "day" || m.Period != "2099-12-08" || !strings.Contains(m.CurrentSlot, "отменено") {
			t.Fatal(m)
		}
	}
}

func TestScheduleInboxCancelDuringRosterLookup(t *testing.T) {
	f := newLessonInbox(t)
	e := f.lesson("2099-12-07", "1", true)
	dir := f.dir
	cancel := sync.OnceFunc(func() { f.cancel(e) })
	dir.roster = func(ctx context.Context, group string, course int32) ([]string, error) {
		cancel()
		return f.dir.roster(ctx, group, course)
	}
	for _, m := range f.deliver(dir, "teacher", "former", "member") {
		if !strings.HasPrefix(m.EventKey, "change:") || !strings.Contains(m.CurrentSlot, "отменено") {
			t.Fatal(m)
		}
	}
}

func (f *lessonInbox) cycle() (*pb.Event, func(string, ...*rpc.CycleResourceOverride)) {
	t := f.t
	t.Helper()
	ctx := t.Context()
	load, err := f.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: en.EventType_EVENT_TYPE_CYCLE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, PlannedHours: 8, HoursPerClass: 4,
	}}, f.as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{
		TermId: "term", Workload: []*rpc.WorkloadRef{{Id: load.Msg.Item.Id, Revision: load.Msg.Item.Revision}},
		Schedule: &rpc.CycleSchedule{Date: "2099-12-07", StartMinute: 510, HoursPerDay: 4},
	}, f.as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	read := func() *rpc.Cycle {
		t.Helper()
		r, err := f.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{TermId: "term"}, f.as("scheduler")))
		if err != nil || len(r.Msg.Cycles) != 1 || len(r.Msg.Cycles[0].Days) != 2 {
			t.Fatalf("cycle: %v %v", r, err)
		}
		return r.Msg.Cycles[0]
	}
	c := read()
	assign := func(teacher string, overrides ...*rpc.CycleResourceOverride) {
		t.Helper()
		resources := &rpc.CycleResources{InstructorId: teacher, RoomIds: []string{"a214"}, Overrides: overrides}
		if _, err := f.CycleAssign(ctx, signed(&rpc.CycleAssignRequest{
			DepartmentId: plannerDepartment, Assignments: []*rpc.CycleAssignment{{
				Cycle: &rpc.WorkloadRef{Id: c.Id, Revision: c.Revision}, Resources: resources,
			}},
		}, f.as("head"))); err != nil {
			t.Fatal(err)
		}
		c = read()
		if !c.Confirmed {
			t.Fatal("cycle not confirmed")
		}
	}
	assign("teacher")
	f.dir.roster = func(context.Context, string, int32) ([]string, error) { return []string{"member"}, nil }
	f.deliver(f.dir, "teacher", "member")
	return c.Days[0].Event, assign
}

func TestScheduleInboxReplacementThenRoomChange(t *testing.T) {
	f := newLessonInbox(t)
	first, assign := f.cycle()
	override := &rpc.CycleResourceOverride{EventId: first.Id, InstructorId: new("teacher-2")}
	assign("teacher", override)
	override.Rooms = &rpc.ResourceSelection{Ids: []string{"b"}}
	assign("teacher", override)
	got := f.deliver(f.dir, "teacher", "teacher-2", "member")
	if m := got["teacher"]; m.TargetId != "day" || m.Period != first.Details.Date || strings.Contains(m.CurrentSlot, "102") {
		t.Fatal(m)
	}
	for _, id := range []string{"teacher-2", "member"} {
		if m := got[id]; m.TargetId != first.Id || !strings.Contains(m.CurrentSlot, "102") {
			t.Fatal(m)
		}
	}
}

func TestScheduleInboxWithdrawalAfterCycleReplacement(t *testing.T) {
	f := newLessonInbox(t)
	first, assign := f.cycle()
	assign("teacher-2")
	f.transferSubject()
	got := f.deliver(f.dir, "teacher", "teacher-2", "member")
	for _, m := range got {
		checkWithdrawnLesson(t, m, first.Details.Date)
	}
	for _, id := range []string{"teacher-2", "member"} {
		if m := got[id]; m.EventKey != got["member"].EventKey || !strings.Contains(m.CurrentSlot, "Снято") || !strings.Contains(m.CurrentSlot, "занятий 2") {
			t.Fatal(m)
		}
	}
}

func TestScheduleInboxDecisionRequiresDepartmentAccess(t *testing.T) {
	f := newLessonInbox(t)
	first, _ := f.cycle()
	author := service.Actor{ID: "teacher", Teacher: true, AssignmentDepartments: []int32{plannerDepartment}, Departments: []int32{plannerDepartment}}
	r, err := f.svc.CreateChange(t.Context(), &rpc.ChangeCreateRequest{
		Type: en.ChangeType_CHANGE_TYPE_MOVE, RequestingDepartmentId: plannerDepartment, EventId: first.Id, Revision: first.Revision,
		Date: "2099-12-09", StartMinute: new(int32(600)), Reason: "private",
	}, author, nil)
	if err != nil || r.Change == nil {
		t.Fatalf("request: %v %v", r, err)
	}
	decided, err := f.ChangeDecide(t.Context(), signed(&rpc.ChangeDecideRequest{
		Id: r.Change.Id, ReviewStep: r.Change.ReviewStep, Approve: true, Decision: "private",
	}, f.as("reviewer")))
	if err != nil || decided.Msg.GetChange().GetStatus() != en.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("approve: %v %v", decided, err)
	}
	f.dir.author = author
	job := inboxdelivery.Event{Key: "change:" + r.Change.Id, Target: r.Change.Id}
	msg, err := f.svc.ChangeAlerts(f.dir)(t.Context(), job)
	if err != nil || len(msg) != 2 || msg[1].RecipientUuid != author.ID || !strings.Contains(msg[1].CurrentSlot, "согласована") {
		t.Fatalf("combined approval: %v %v", msg, err)
	}
	f.dir.author.AssignmentDepartments = nil
	got := f.deliver(f.dir, "teacher", "member")
	if m := got["teacher"]; m.TargetId != first.Id || m.Period != "2099-12-09" || strings.Contains(m.CurrentSlot, "согласована") {
		t.Fatal(m)
	}
}
