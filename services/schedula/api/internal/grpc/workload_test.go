package grpc_test

import (
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"

	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestWorkloadSaveChecksEachInstructorOncePerRequest(t *testing.T) {
	ctx := t.Context()
	var lookups atomic.Int32
	client, as, item := plannerFixtureWithDirectory(t, testDirectory{teacherLookups: &lookups})
	req := &rpc.WorkloadSaveRequest{}
	for _, kind := range []scheduleenum.EventType{scheduleenum.EventType_EVENT_TYPE_CLASS, scheduleenum.EventType_EVENT_TYPE_LAB} {
		req.Items = append(req.Items, &rpc.WorkloadItem{
			TermId: item.TermId, SubjectId: item.SubjectId, InstructorId: "teacher",
			Type: kind, Audiences: item.Audiences, PlannedHours: 6, HoursPerClass: 2,
		})
	}
	for i := int32(1); i <= 2; i++ {
		result, err := client.WorkloadSave(ctx, signed(req, as("scheduler")))
		if err != nil || len(result.Msg.Items) != 2 || lookups.Load() != i {
			t.Fatalf("batch %d: teacher lookups %d, error %v", i, lookups.Load(), err)
		}
		req.Items = result.Msg.Items
	}
}

func TestWorkloadSaveMultipleKinds(t *testing.T) {
	ctx := t.Context()
	client, as, fixture := plannerFixture(t)
	lecture := &rpc.WorkloadItem{
		Id: "cbf31389-131e-47ff-9011-47d3a82ac880", TermId: fixture.TermId, SubjectId: fixture.SubjectId, DepartmentId: fixture.DepartmentId,
		Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, Audiences: fixture.Audiences, PlannedHours: 6, HoursPerClass: 2,
	}
	practice := &rpc.WorkloadItem{
		Id: "ce2e1cd4-da09-4efb-abe5-1b27b523f671", TermId: lecture.TermId, SubjectId: lecture.SubjectId, DepartmentId: lecture.DepartmentId,
		Type: scheduleenum.EventType_EVENT_TYPE_CLASS, Audiences: lecture.Audiences, HoursPerClass: 3,
	}
	request := &rpc.WorkloadSaveRequest{Items: []*rpc.WorkloadItem{lecture, practice}}
	if _, err := client.WorkloadSave(ctx, signed(request, as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student saved workload: %v", err)
	}
	save := func(request *rpc.WorkloadSaveRequest) (*connect.Response[rpc.WorkloadSaveResponse], error) {
		return client.WorkloadSave(ctx, signed(request, as("scheduler")))
	}
	fetch := func(want int) {
		t.Helper()
		result, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: lecture.TermId}, as("scheduler")))
		if err != nil || len(result.Msg.Items) != want {
			t.Fatalf("expected %d positions: %v %v", want, result, err)
		}
	}
	if _, err := save(request); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid second position was accepted: %v", err)
	}
	fetch(1)

	practice.PlannedHours = 9
	for range 2 {
		result, err := save(request)
		if err != nil || len(result.Msg.Items) != 2 || result.Msg.Item != nil {
			t.Fatalf("create or retry: %v %v", result, err)
		}
		for i, item := range result.Msg.Items {
			input := request.Items[i]
			if item.Id != input.Id || item.Revision != 1 || item.Type != input.Type || item.PlannedHours != input.PlannedHours ||
				item.HoursPerClass != input.HoursPerClass || item.DateFrom != fixture.DateFrom || item.DateTo != fixture.DateTo {
				t.Fatalf("unexpected workload: %v", item)
			}
		}
	}
	fetch(3)

	fixture.DateFrom, fixture.DateTo = "2026-12-01", "2026-12-20"
	legacy, err := save(&rpc.WorkloadSaveRequest{Item: fixture})
	if err != nil {
		t.Fatal(err)
	}
	item := legacy.Msg.Item
	item.DateFrom, item.DateTo = "", ""
	item.PlannedHours++
	lab := &rpc.WorkloadItem{
		Id: "8f32ac99-59a4-4a2e-bec7-810fd265112f", TermId: item.TermId, SubjectId: item.SubjectId, DepartmentId: item.DepartmentId,
		Type: scheduleenum.EventType_EVENT_TYPE_LAB, Audiences: item.Audiences, HoursPerClass: 2,
	}
	edit := &rpc.WorkloadSaveRequest{Items: []*rpc.WorkloadItem{item, lab}}
	if _, err := save(edit); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid new kind was accepted during edit: %v", err)
	}
	fetch(3)

	lab.PlannedHours = 4
	updated, err := save(edit)
	if err != nil || len(updated.Msg.Items) != 2 {
		t.Fatalf("edit workload and add another kind: %v %v", updated, err)
	}
	changed, added := updated.Msg.Items[0], updated.Msg.Items[1]
	if changed.Id != item.Id || changed.Revision != item.Revision+1 || changed.DateFrom != fixture.DateFrom ||
		changed.DateTo != fixture.DateTo || changed.PlannedHours != item.PlannedHours {
		t.Fatalf("unexpected updated workload: %v", changed)
	}
	if added.Id != lab.Id || added.Revision != 1 || added.Type != lab.Type || added.PlannedHours != lab.PlannedHours ||
		added.DateFrom != "2026-11-30" || added.DateTo != "2026-12-26" {
		t.Fatalf("unexpected added workload: %v", added)
	}
	fetch(4)

	lab.Id = "4dec1ad5-4db4-4979-92ed-e777f93b8682"
	if _, err := save(&rpc.WorkloadSaveRequest{Items: []*rpc.WorkloadItem{lab, item}}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale workload edit was accepted alongside a new position: %v", err)
	}
	fetch(4)
}

func TestWorkloadPeriodPreservesPlacedOccurrences(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	work, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", InstructorId: "teacher", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, PlannedHours: 4, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	item := work.Msg.Item
	const first, last = "2026-12-07", "2026-12-14"
	scheduler := client.as("scheduler")
	placement, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: first, Repeat: &rpc.WorkloadRepeat{
			DateTo: last, Weekday: 1, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY,
		}},
		RoomId: "a214", StartMinute: 540, RequestId: "395b1034-92ea-40c9-b20c-c1f2a3956c96", SelectedDates: []string{first, last},
	}, scheduler))
	if err != nil || len(placement.Msg.EventIds) != 2 {
		t.Fatalf("place workload: %v, %v", placement, err)
	}
	publishedID, draftID := placement.Msg.EventIds[0], placement.Msg.EventIds[1]
	publication, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{
		Id: publishedID, Revision: 1,
	}, client.as("publisher")))
	if err != nil || len(publication.Msg.Events) != 1 {
		t.Fatalf("publish one date: %v, %v", publication, err)
	}
	for _, day := range []string{first, last} {
		item.DateFrom, item.DateTo = day, day
		if _, err := client.saveWorkload(ctx, item); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("period %s excludes an active occurrence: %v", day, err)
		}
	}
	if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: draftID, Revision: 1}, scheduler)); err != nil {
		t.Fatal(err)
	}
	item.DateFrom, item.DateTo = first, first
	updated, err := client.saveWorkload(ctx, item)
	if err != nil || updated.Msg.Item.GetRevision() != item.Revision+1 || updated.Msg.Item.GetDateTo() != first || updated.Msg.Item.GetPublishedHours() != 2 {
		t.Fatalf("the removed draft should no longer prevent changing the period: %v, %v", updated, err)
	}
}

func TestWorkloadBatchInheritsNewSubjectDepartment(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	audiences := []*pb.Audience{{Group: "301", Course: 3}}
	request := &rpc.WorkloadSaveRequest{Items: []*rpc.WorkloadItem{
		{Id: "fa66e9e9-4a52-4c75-b8e2-f5bc6b29a031", TermId: "term", SubjectId: "subject", InstructorId: "teacher", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: audiences, PlannedHours: 4, HoursPerClass: 2},
		{Id: "fa66e9e9-4a52-4c75-b8e2-f5bc6b29a032", TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_CLASS,
			Audiences: audiences, PlannedHours: 4, HoursPerClass: 2},
	}}
	for range 2 {
		saved, err := client.WorkloadSave(ctx, signed(request, client.as("scheduler")))
		if err != nil || len(saved.Msg.Items) != 2 {
			t.Fatalf("save or retry workload batch: %v, %v", saved, err)
		}
		for i, item := range saved.Msg.Items {
			if item.Id != request.Items[i].Id || item.DepartmentId != plannerDepartment || item.Revision != 1 {
				t.Fatalf("inconsistent subject department on workload %v", item)
			}
		}
	}
}

func TestWorkloadInstructorMigration(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	migrations := testMigrations(t, db)
	if _, err := migrations.DownTo(ctx, 19); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"INSERT INTO terms VALUES ('t','Семестр','2026-09-01','2026-12-31')",
		"INSERT INTO subjects(id,name) VALUES ('s','Дисциплина')",
		"INSERT INTO faculties(id,name,revision) VALUES ('f','Факультет',1)",
		`INSERT INTO course_plans(id,revision,term_id,faculty_id,course,date_from,date_to,groups,disciplines,calendar)
		VALUES ('p',1,'t','f',1,'2026-09-01','2026-12-31','[]','[{"ID":"line","SubjectID":"s","InstructorID":"teacher","Type":1,"PlannedHours":4,"HoursPerClass":2}]','[{"Type":1,"DateFrom":"2026-09-01T00:00:00Z","DateTo":"2026-12-31T00:00:00Z"}]')`,
		`INSERT INTO workload_items(id,revision,term_id,subject_id,type,audiences,instructor_id,date_from,date_to,planned_hours,hours_per_class,duration_minutes)
		VALUES ('w',1,'t','s',1,'[{"Group":"301"}]','teacher','2026-09-01','2026-12-31',4,2,100)`,
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	assertTeachers := func() {
		t.Helper()
		var matches bool
		if err := db.Raw(`SELECT w.instructor_id = 'teacher' AND p.disciplines->0->>'InstructorID' = 'teacher'
			FROM workload_items w, course_plans p WHERE w.id='w' AND p.id='p'`).Scan(&matches).Error; err != nil || !matches {
			t.Fatal(matches, err)
		}
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	assertTeachers()
	if _, err := migrations.DownTo(ctx, 19); err != nil {
		t.Fatal(err)
	}
	assertTeachers()
	if _, err := migrations.UpTo(ctx, 20); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("ALTER TABLE workload_items DROP CONSTRAINT workload_owner, DROP COLUMN instructor_id").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE course_plans SET disciplines = disciplines #- '{0,InstructorID}' WHERE id = 'p'").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE workload_items SET instructor_id = 'teacher' WHERE id = 'w'").Error; err != nil {
		t.Fatal(err)
	}
	var repaired bool
	if err := db.Raw(`SELECT w.instructor_id = 'teacher' AND p.disciplines->0->>'InstructorID' IS NULL
		AND p.disciplines->0->>'SubjectID' = 's' AND w.planned_hours = 4
		FROM workload_items w, course_plans p WHERE w.id='w' AND p.id='p'`).Scan(&repaired).Error; err != nil || !repaired {
		t.Fatal(repaired, err)
	}
}
