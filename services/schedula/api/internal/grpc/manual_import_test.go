package grpc_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestManualImportWrites(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	subject := &pb.Subject{Id: "import-anatomy", Name: "Импорт анатомии", DepartmentId: plannerDepartment}
	write := func(subjects ...*pb.Subject) (*connect.Response[rpc.CatalogSaveResponse], error) {
		return f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{
			SubjectsCreateOnly: true, Catalog: &pb.Catalog{Subjects: subjects},
		}, f.as("admin")))
	}
	if saved, err := write(subject); err != nil || saved.Msg.SubjectsCreated != 1 {
		t.Fatalf("create subject: %v, %v", saved, err)
	}
	if saved, err := write(&pb.Subject{Id: "alternative-id", Name: strings.ToLower(subject.Name), DepartmentId: subject.DepartmentId}); err != nil || saved.Msg.SubjectsUnchanged != 1 {
		t.Fatalf("repeat subject by name: %v, %v", saved, err)
	}
	if _, err := write(&pb.Subject{Id: "different-chair", Name: strings.ToUpper(subject.Name), DepartmentId: 24}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("case-insensitive department conflict: %v", err)
	}
	if saved, err := write(
		&pb.Subject{Id: "lab", Name: "Лабораторная диагностика", DepartmentId: plannerDepartment},
		&pb.Subject{Id: "lab-copy", Name: "лабораторная диагностика", DepartmentId: plannerDepartment},
	); err != nil || saved.Msg.SubjectsCreated != 1 || saved.Msg.SubjectsUnchanged != 1 {
		t.Fatalf("duplicate subject in batch: %v, %v", saved, err)
	}
	if _, err := write(
		&pb.Subject{Id: "rollback-subject", Name: "Откат импорта", DepartmentId: plannerDepartment},
		&pb.Subject{Id: subject.Id, Name: "Перезапись", DepartmentId: subject.DepartmentId},
	); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("overwrite subject: %v", err)
	}
	if saved, err := write(&pb.Subject{Id: "rollback-subject", Name: "Откат импорта", DepartmentId: plannerDepartment}); err != nil || saved.Msg.SubjectsCreated != 1 {
		t.Fatalf("partial subject write: %v, %v", saved, err)
	}
	faculty, err := f.FacultySave(ctx, signed(&rpc.FacultySaveRequest{Faculty: &rpc.Faculty{Id: "import-medicine", Name: "Лечебное дело"}}, f.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	input := &rpc.CoursePlanSaveRequest{Plan: &rpc.CoursePlan{
		Id: "import-plan", TermId: "term", FacultyId: faculty.Msg.Faculty.Id, Course: 1,
		DateFrom: "2026-09-01", DateTo: "2027-01-31", Groups: []string{"101"},
		Disciplines: []*rpc.CourseDiscipline{{
			Id: "anatomy-lecture", SubjectId: subject.Id, DepartmentId: plannerDepartment,
			Type: enums.EventType_EVENT_TYPE_LECTURE, PlannedHours: 19, HoursPerClass: 2,
		}},
		Calendar: []*rpc.CoursePeriod{{
			Type: enums.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: "2026-09-01", DateTo: "2027-01-31",
		}},
	}}
	if preview, err := f.CoursePlanPreview(ctx, signed(input, f.as("admin"))); err != nil || preview.Msg.Plan.Disciplines[0].PlannedHours != 19 {
		t.Fatalf("preview plan: %v, %v", preview, err)
	}
	if plans, err := f.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: "term"}, f.as("admin"))); err != nil || len(plans.Msg.Plans) != 0 {
		t.Fatalf("preview saved a plan: %v, %v", plans, err)
	}
	if result, err := f.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, f.as("admin"))); err != nil || len(result.Msg.Items) != 0 {
		t.Fatalf("preview saved workload: %v, %v", result, err)
	}
	if result, err := f.CoursePlanSave(ctx, signed(input, f.as("admin"))); err != nil || result.Msg.Plan.Id != input.Plan.Id {
		t.Fatalf("apply plan: %v, %v", result, err)
	}
}

func TestWorkbookPreviewOriginals(t *testing.T) {
	dir := os.Getenv("SCHEDULA_IMPORT_FIXTURES")
	if dir == "" {
		t.Skip("SCHEDULA_IMPORT_FIXTURES is not set")
	}
	f := newWorkloadFixture(t)
	read := func(name string) *rpc.ImportWorkbookRequest {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		return &rpc.ImportWorkbookRequest{FileName: name, Content: data}
	}
	ctx := t.Context()
	subjectFile := read("Карта дисциплин 25.11.2026.xlsx")
	roomFile := read("ЭКРАН_осень2026 (октябрь-январь).xlsx")
	subjects, err := f.SubjectImportPreview(ctx, signed(subjectFile, f.as("admin")))
	if err != nil || len(subjects.Msg.Subjects) != 936 {
		t.Fatalf("preview original subject map: %v", err)
	}
	rooms, err := f.RoomImportPreview(ctx, signed(roomFile, f.as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	sites := map[string]bool{}
	for _, row := range rooms.Msg.Rooms {
		if row.Number == "201" && row.Site != "" {
			sites[row.Site] = true
		}
	}
	if len(sites) < 2 {
		t.Fatal("original screen lost rooms with the same number in different buildings")
	}
	if _, err := f.SubjectImportPreview(ctx, signed(roomFile, f.as("admin"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accept room workbook as subject map: %v", err)
	}
	if _, err := f.RoomImportPreview(ctx, signed(subjectFile, f.as("admin"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accept subject map as room workbook: %v", err)
	}
}

func TestWorkbookPreviewRejectsOtherFiles(t *testing.T) {
	f := newWorkloadFixture(t)
	for _, file := range []*rpc.ImportWorkbookRequest{
		{FileName: "план.plx", Content: []byte("неверное расширение")},
		{FileName: "книга.xlsx", Content: []byte("неверное содержимое")},
		{FileName: "пустая.xlsx"},
	} {
		if _, err := f.SubjectImportPreview(t.Context(), signed(file, f.as("admin"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("accept invalid subject workbook %v: %v", file.FileName, err)
		}
		if _, err := f.RoomImportPreview(t.Context(), signed(file, f.as("admin"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("accept invalid room workbook %v: %v", file.FileName, err)
		}
		if _, err := f.SubjectImportPreview(t.Context(), signed(file, f.as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("preview catalog without permission: %v", err)
		}
		if _, err := f.RoomImportPreview(t.Context(), signed(file, f.as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("preview rooms without permission: %v", err)
		}
	}
	file := &rpc.ImportWorkbookRequest{FileName: "проверка.xlsx", Content: []byte("неверное содержимое")}
	for _, scenario := range []struct {
		user    string
		subject connect.Code
		room    connect.Code
	}{
		{"room-reader", connect.CodePermissionDenied, connect.CodePermissionDenied},
		{"room-editor", connect.CodePermissionDenied, connect.CodeInvalidArgument},
		{"scheduler", connect.CodePermissionDenied, connect.CodeInvalidArgument},
		{"catalog-editor", connect.CodeInvalidArgument, connect.CodeInvalidArgument},
	} {
		if _, err := f.SubjectImportPreview(t.Context(), signed(file, f.as(scenario.user))); connect.CodeOf(err) != scenario.subject {
			t.Errorf("%s subject preview: %v", scenario.user, err)
		}
		if _, err := f.RoomImportPreview(t.Context(), signed(file, f.as(scenario.user))); connect.CodeOf(err) != scenario.room {
			t.Errorf("%s room preview: %v", scenario.user, err)
		}
	}
}
