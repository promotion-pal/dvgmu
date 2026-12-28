package app

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/tasks"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	files "fesmu/contract/file/service"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

type legacyStudyRenderer struct {
	fileconnect.UnimplementedFilesServiceHandler
	t *testing.T
}

func (r legacyStudyRenderer) GetStudyCertificateValues(_ context.Context, req *connect.Request[files.GetStudyCertificateValuesRequest]) (*connect.Response[files.GetStudyCertificateValuesResponse], error) {
	if req.Msg.Profile.GetStudent().GetGroup() != "A-1" {
		r.t.Error("missing profile")
	}
	return connect.NewResponse(&files.GetStudyCertificateValuesResponse{Values: map[string]string{"last_name": req.Msg.Profile.GetUser().GetLastName(), "birthday": "29.02.2004"}}), nil
}

func (r legacyStudyRenderer) RenderDocument(_ context.Context, req *connect.Request[files.RenderDocumentRequest]) (*connect.Response[files.RenderDocumentResponse], error) {
	if !req.Msg.ValidateOnly && strings.Contains(req.Msg.Html, "{{order_number}}") {
		values := make(map[string]string)
		for _, field := range req.Msg.Fields {
			values[field.Name] = field.Value
		}
		content := "%PDF-test " + values["last_name"] + " " + values["order_number"] + " " + values["order_date"]
		return connect.NewResponse(&files.RenderDocumentResponse{Content: []byte(content)}), nil
	}
	if !req.Msg.ValidateOnly {
		want := []string{"A-1", "29.02.2004", "Нет", "0", "2025", "Иванов П.", "Тестова А.", "Р-18", "01.09.2026", "2", "Справка", "Учёба", "Нет", "Иванов Пётр"}
		if len(req.Msg.Fields) != len(want) {
			r.t.Errorf("unexpected fields %v", req.Msg.Fields)
		} else {
			for i, field := range req.Msg.Fields {
				if field.Value != want[i] {
					r.t.Errorf("%s: got %q, want %q", field.Name, field.Value, want[i])
				}
			}
		}
	}
	return connect.NewResponse(&files.RenderDocumentResponse{Content: []byte("%PDF-test")}), nil
}

func TestStudyCertificatePrintSources(t *testing.T) {
	dsn := os.Getenv("TASKS_TEST_DSN")
	if dsn == "" {
		t.Skip("set TASKS_TEST_DSN to a test PostgreSQL database")
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	db, err := gorm.Open(postgres.Open(dsn))
	must(err)
	sqlDB, err := db.DB()
	must(err)
	defer sqlDB.Close()
	tx := db.Begin()
	defer tx.Rollback()
	must(tx.Exec("CREATE SCHEMA print_test; SET LOCAL search_path TO print_test").Error)
	must(tx.Exec(`CREATE TABLE directions(id BIGINT PRIMARY KEY, name TEXT, code TEXT);
		INSERT INTO directions VALUES (1, 'Учёба', 'study');
		CREATE TABLE services(id BIGINT PRIMARY KEY, direction_id BIGINT, name TEXT, code TEXT, description TEXT);
		INSERT INTO services VALUES (1, 1, 'Справка', 'docs', 'Описание'), (2, 1, 'Талон', 'ticket', 'Описание'), (3, 1, 'Зачисление', 'certificate-7', 'Описание')`).Error)
	must(tx.Exec("CREATE TABLE certificate_services(type_id INTEGER PRIMARY KEY, service_id BIGINT); INSERT INTO certificate_services VALUES (6,1),(7,3)").Error)
	for _, name := range []string{
		"00006_create_service_form_versions.sql",
		"00051_document_templates.sql",
		"00052_service_document_templates.sql",
		"00053_study_certificate_requisites.sql",
		"00054_document_mdm_sources.sql",
		"00055_document_sources.sql",
		"00057_document_task_source.sql",
		"00058_document_template_binding_publication.sql",
		"00059_study_scholarship_default.sql",
		"00062_enrollment_certificate.sql",
	} {
		data, err := tasks.MigrationsFS.ReadFile("db/migrations/task/" + name)
		must(err)
		up, _, _ := strings.Cut(string(data), "-- +goose Down")
		must(tx.Exec(up).Error)
	}
	must(tx.Exec("ALTER TABLE services ADD COLUMN applicant_role text DEFAULT 'student', ADD COLUMN certificate_journal boolean DEFAULT false, ADD COLUMN paper boolean DEFAULT true, ADD COLUMN electronic boolean DEFAULT true, ADD COLUMN active boolean DEFAULT true, ADD COLUMN required_route boolean DEFAULT false, ADD COLUMN confidential boolean DEFAULT false; ALTER TABLE directions ADD COLUMN active boolean DEFAULT true; UPDATE services SET certificate_journal = true WHERE id IN (1,3); ALTER TABLE certificate_services RENAME TO legacy_certificate_services").Error)
	mux := http.NewServeMux()
	mux.Handle(fileconnect.NewFilesServiceHandler(legacyStudyRenderer{t: t}))
	srv := httptest.NewServer(mux)
	defer srv.Close()
	t.Setenv("PACKAGE_FILES", srv.URL)
	t.Setenv("DOCUMENT_RENDER_TOKEN", "test")
	ctx := t.Context()
	templates := service.DocumentTemplates{DocumentTemplates: storage.DocumentTemplates{DB: tx}}
	template, err := templates.Get(ctx, 1)
	must(err)
	template.Draft.Html = "{{class}} {{born}} {{ok}} {{course}} {{year}} {{person}} {{staff}} {{ref}} {{issued}} {{count}} {{title}} {{dept}} {{flag}} {{who}}"
	template.Draft.Fields = []*api.DocumentField{
		{Name: "class", Label: "Группа", Type: "text", MdmKey: "student.group"},
		{Name: "born", Label: "Дата", Type: "date", MdmKey: "birthday"},
		{Name: "ok", Label: "Ответ", Type: "boolean", Required: true, Example: structpb.NewBoolValue(true)},
		{Name: "course", Label: "Количество", Type: "number", Required: true},
		{Name: "year", Label: "Год", Type: "number", MdmKey: "student.admission_year"},
		{Name: "person", Label: "Студент", Type: "text", SourceKey: "computed.student_initials"},
		{Name: "staff", Label: "Сотрудник", Type: "text", SourceKey: "computed.employee_initials"},
		{Name: "ref", Label: "Регистрация", Type: "text", SourceKey: "registry.number", Required: true},
		{Name: "issued", Label: "От", Type: "date", SourceKey: "registry.date"},
		{Name: "count", Label: "Экземпляры", Type: "number", SourceKey: "order.copies"},
		{Name: "title", Label: "Услуга", Type: "text", SourceKey: "service.name"},
		{Name: "dept", Label: "Направление", Type: "text", SourceKey: "service.direction"},
		{Name: "flag", Label: "Подпись", Type: "boolean", SourceKey: "service.value", Required: true, ServiceValues: map[string]*structpb.Value{"1": structpb.NewBoolValue(false), "2": structpb.NewBoolValue(true)}},
		{Name: "who", Label: "ФИО", Type: "text", SourceKey: "computed.full_name"},
	}
	save := func() {
		template, err = templates.Save(ctx, template)
		must(err)
	}
	save()
	template, err = templates.Publish(ctx, template.Id, template.Revision, "admin")
	must(err)
	handler := certificateDocument(templates, "test", slog.Default())
	path := "/internal/certificate-orders/study-document"
	request := func(method, body string, status int) []byte {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer test")
		if method == http.MethodPost {
			req.Header.Set("Content-Type", "application/json")
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s: got %d, want %d: %s", method, w.Code, status, w.Body)
		}
		return w.Body.Bytes()
	}
	form := &api.DocumentPrintFields{}
	must(proto.Unmarshal(request("GET", "", 200), form))
	if form.VersionId != template.Versions[0].Id || len(form.Fields) != 2 || form.Fields[0].Name != "ok" || form.Fields[0].Example != nil || form.Fields[1].Name != "course" {
		t.Fatalf("unexpected print form %v", form)
	}
	post := func(version int64, manual string, status int) []byte {
		t.Helper()
		return request("POST", fmt.Sprintf(`{"profile":{"user":{"last_name":"Иванов","first_name":"Пётр"},"student":{"group":"A-1","admission_year":2025}},
			"context":{"employee.last_name":"Тестова","employee.first_name":"Анна","registry.number":"Р-18","registry.date":"01.09.2026","order.copies":"2","service.name":"Не доверять"},
			"versionId":%d,"manual":%s}`, version, manual), status)
	}
	const valid = `{"ok":false,"course":0}`
	if string(post(form.VersionId, valid, 200)) != "%PDF-test" {
		t.Fatal("missing PDF")
	}
	post(form.VersionId+1, valid, 400)
	post(form.VersionId, `{"ok":false,"course":0,"class":null}`, 400)
	post(form.VersionId, `{"ok":false,"course":0,"unknown":"injected"}`, 400)
	post(form.VersionId, `{"course":0}`, 400)
	for _, name := range []string{"staff", "ref", "issued", "count", "title", "person", "flag"} {
		post(form.VersionId, fmt.Sprintf(`{"course":0,"ok":false,"%s":"подмена"}`, name), 400)
	}
	taskField := &api.DocumentField{
		Name: "task_number", Label: "Номер заявки", Type: "text", Required: true,
		SourceKey: "task.field", TaskFields: map[string]string{"1": "@number"},
	}
	certificateDraft := proto.CloneOf(template)
	certificateDraft.Draft.Html += " {{task_number}}"
	certificateDraft.Draft.Fields = append(certificateDraft.Draft.Fields, taskField)
	rejected, err := templates.Save(ctx, certificateDraft)
	must(err)
	if _, err := templates.Publish(ctx, rejected.Id, rejected.Revision, "admin"); connect.CodeOf(err) != connect.CodeInvalidArgument ||
		!strings.Contains(err.Error(), "«Поле заявки» недоступен для справок из журнала") {
		t.Fatalf("accepted a task field for the study certificate: %v", err)
	}
	if string(post(form.VersionId, valid, 200)) != "%PDF-test" {
		t.Fatal("rejected publication affected the previous PDF")
	}
	template.Revision = rejected.Revision

	taskField.TaskFields = map[string]string{"2": "@number"}
	ticket, err := templates.Save(ctx, &api.DocumentTemplate{
		Draft: &api.DocumentDraft{
			Title: "Талон", Html: "{{task_number}}", Fields: []*api.DocumentField{taskField}, AutoPdfServiceIds: []int64{2},
		},
		Services: &api.DocumentTemplateServices{ServiceIds: []int64{2}},
	})
	must(err)
	ticket, err = templates.Publish(ctx, ticket.Id, ticket.Revision, "admin")
	must(err)
	if len(ticket.Versions) != 1 {
		t.Fatalf("unexpected ticket versions %v", ticket.Versions)
	}
	flagIndex := slices.IndexFunc(template.Draft.Fields, func(field *api.DocumentField) bool { return field.Name == "flag" })
	flag := template.Draft.Fields[flagIndex]
	delete(flag.ServiceValues, "1")
	save()
	if _, err := templates.Publish(ctx, template.Id, template.Revision, "admin"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("published without a required value for the assigned service: %v", err)
	}
	template.Draft.Fields[flagIndex].ServiceValues["1"] = structpb.NewBoolValue(false)
	for _, key := range []string{"student.group", "passport.number"} {
		template.Draft.Fields[1].MdmKey = key
		save()
		if _, err := templates.Publish(ctx, template.Id, template.Revision, "admin"); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("published incompatible or unknown source %q: %v", key, err)
		}
	}

	path = "/internal/certificate-orders/enrollment-document"
	enrollment := &api.DocumentPrintFields{}
	must(proto.Unmarshal(request("GET", "", 200), enrollment))
	if enrollment.VersionId == form.VersionId {
		t.Fatal("enrollment returned the study publication")
	}
	for name, kind := range map[string]string{"order_number": "text", "order_date": "date"} {
		if !slices.ContainsFunc(enrollment.Fields, func(f *api.DocumentField) bool {
			return f.Name == name && f.Type == kind && f.Required && f.DefaultValue == nil
		}) {
			t.Fatalf("missing required manual field %s: %v", name, enrollment.Fields)
		}
	}
	post(enrollment.VersionId, `{"order_date":"2026-08-03"}`, 400)
	post(enrollment.VersionId, `{"order_number":"П-1"}`, 400)
	post(form.VersionId, `{"order_number":"П-1","order_date":"2026-08-03"}`, 400)
	for _, tc := range []struct{ surname, number, date, formatted string }{
		{"Иванов", "П-1", "2026-08-03", "03.08.2026"},
		{"Петров", "Б-22", "2025-09-11", "11.09.2025"},
	} {
		body := fmt.Sprintf(`{"profile":{"user":{"last_name":%q},"student":{"group":"A-1"}},
			"context":{"registry.number":"101","registry.date":"01.09.2026"},
			"versionId":%d,"manual":{"order_number":%q,"order_date":%q}}`, tc.surname, enrollment.VersionId, tc.number, tc.date)
		if got := string(request("POST", body, 200)); got != "%PDF-test "+tc.surname+" "+tc.number+" "+tc.formatted {
			t.Fatalf("unexpected enrollment render: %q", got)
		}
	}
	draft, err := templates.Get(ctx, 2)
	must(err)
	for _, f := range draft.Draft.Fields {
		if f.Name == "order_date" {
			f.Required = false
		}
	}
	draft, err = templates.Save(ctx, draft)
	must(err)
	if _, err := templates.Publish(ctx, draft.Id, draft.Revision, "admin"); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "order_date") {
		t.Fatalf("published enrollment with optional date: %v", err)
	}
	must(tx.Exec("UPDATE service_document_templates SET published = FALSE WHERE service_id = 3").Error)
	request("GET", "", 204)
	post(0, "{}", 204)
	post(enrollment.VersionId, `{"order_number":"П-1","order_date":"2026-08-03"}`, 400)
}
