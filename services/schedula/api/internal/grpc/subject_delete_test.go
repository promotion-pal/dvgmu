package grpc_test

import (
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestSubjectDeleteAndReimport(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	editor := f.as("catalog-editor")
	const name = "Клиническая анатомия"
	create := &rpc.CatalogSaveRequest{SubjectsCreateOnly: true, Catalog: &pb.Catalog{
		Subjects: []*pb.Subject{{Name: " Клиническая   анатомия ", DepartmentId: plannerDepartment}},
	}}
	fetch := func(name string) *pb.Subject {
		t.Helper()
		result, err := f.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{Projection: rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS}, editor))
		if err != nil {
			t.Fatal(err)
		}
		for _, subject := range result.Msg.Catalog.Subjects {
			if subject.Name == name {
				return subject
			}
		}
		return nil
	}
	if result, err := f.CatalogSave(ctx, signed(create, editor)); err != nil || result.Msg.SubjectsCreated != 1 {
		t.Fatalf("create subject without ID: %v, %v", result, err)
	}
	first := fetch(name)
	if first.GetId() == "" || first.DepartmentId != plannerDepartment {
		t.Fatalf("generated subject: %v", first)
	}
	if result, err := f.CatalogSave(ctx, signed(create, editor)); err != nil || result.Msg.SubjectsUnchanged != 1 || fetch(name).GetId() != first.Id {
		t.Fatalf("repeat import did not reuse the existing subject: %v, %v", result, err)
	}
	remove := &rpc.SubjectDeleteRequest{SubjectId: first.Id, ExpectedName: first.Name, ExpectedDepartmentId: first.DepartmentId}
	for _, user := range []string{"student", "scheduler", "teacher", "kafedra-reviewer"} {
		if _, err := f.SubjectDelete(ctx, signed(remove, f.as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s could delete subject: %v", user, err)
		}
	}
	rename := &rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Subjects: []*pb.Subject{{
		Id: first.Id, Name: "Прикладная анатомия", DepartmentId: plannerDepartment,
		ExpectedName: first.Name, ExpectedDepartmentId: new(first.DepartmentId),
	}}}}
	if _, err := f.CatalogSave(ctx, signed(rename, editor)); err != nil {
		t.Fatal(err)
	}
	if _, err := f.SubjectDelete(ctx, signed(remove, editor)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale delete accepted: %v", err)
	}
	remove.ExpectedName = rename.Catalog.Subjects[0].Name
	for range 2 {
		if _, err := f.SubjectDelete(ctx, signed(remove, editor)); err != nil {
			t.Fatalf("delete or retry: %v", err)
		}
	}
	if fetch(remove.ExpectedName) != nil {
		t.Fatal("deleted subject remained in the catalog")
	}
	if _, err := f.CatalogSave(ctx, signed(rename, editor)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale edit recreated a deleted subject: %v", err)
	}
	if result, err := f.CatalogSave(ctx, signed(create, editor)); err != nil || result.Msg.SubjectsCreated != 1 {
		t.Fatalf("reimport after deletion: %v, %v", result, err)
	}
	if latest := fetch(name); latest.GetId() == "" || latest.Id == first.Id {
		t.Fatalf("reimport did not get a fresh ID: %v", latest)
	}
	if _, err := f.SubjectDelete(ctx, signed(remove, editor)); err != nil || fetch(name) == nil {
		t.Fatalf("retry affected reimported subject: %v", err)
	}
}

func TestSubjectDeleteWithReferences(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	admin := f.as("admin")
	const (
		workloadID = "with-workload"
		eventID    = "with-event"
		planID     = "with-plan"
	)
	subjects := []*pb.Subject{
		{Id: workloadID, Name: "С нагрузкой", DepartmentId: plannerDepartment},
		{Id: eventID, Name: "С занятием", DepartmentId: plannerDepartment},
		{Id: planID, Name: "В плане без групп", DepartmentId: plannerDepartment},
	}
	if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Subjects: subjects}}, admin)); err != nil {
		t.Fatal(err)
	}
	audiences := []*pb.Audience{{Group: "301", Course: 3}}
	if _, err := f.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: workloadID, DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_LECTURE,
		Audiences: audiences, PlannedHours: 4, HoursPerClass: 2,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: eventID, Type: enums.EventType_EVENT_TYPE_LECTURE, Audiences: audiences, DurationMinutes: 90,
	}}, f.as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Exec("UPDATE events SET deleted_at = now() WHERE subject_id = ?", eventID).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: &rpc.Faculty{Id: "subject-faculty", Name: "Факультет"}}, admin)); err != nil {
		t.Fatal(err)
	}
	const from, to = "2026-09-01", "2027-01-31"
	if _, err := f.CoursePlanSave(ctx, signed(&rpc.CoursePlanSaveRequest{Plan: &rpc.CoursePlan{
		Id: "without-groups", TermId: "term", FacultyId: "subject-faculty", Course: 3, DateFrom: from, DateTo: to,
		Calendar: []*rpc.CoursePeriod{{Type: enums.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: from, DateTo: to}},
		Disciplines: []*rpc.CourseDiscipline{{
			Id: "lecture", SubjectId: planID, DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_LECTURE, PlannedHours: 4, HoursPerClass: 2,
		}},
	}}, admin)); err != nil {
		t.Fatal(err)
	}
	for _, subject := range subjects {
		_, err := f.SubjectDelete(ctx, signed(&rpc.SubjectDeleteRequest{
			SubjectId: subject.Id, ExpectedName: subject.Name, ExpectedDepartmentId: subject.DepartmentId,
		}, admin))
		message := "нагрузкой или занятиями"
		if subject.Id == planID {
			message = "в учебном плане"
		}
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), message) {
			t.Errorf("delete referenced subject %s: %v", subject.Id, err)
		}
	}
	result, err := f.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{Projection: rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS}, admin))
	if err != nil {
		t.Fatal(err)
	}
	for _, subject := range subjects {
		if !slices.ContainsFunc(result.Msg.Catalog.Subjects, func(row *pb.Subject) bool { return row.Id == subject.Id }) {
			t.Errorf("referenced subject disappeared: %s", subject.Id)
		}
	}
}
