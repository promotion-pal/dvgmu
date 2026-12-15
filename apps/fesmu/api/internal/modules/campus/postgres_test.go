package campus

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	api "dvgmu/api"
	"dvgmu/api/internal/auth"
	ce "fesmu/contract/fesmu/campus/control/entity"
	clinic "fesmu/contract/fesmu/campus/control/service"
	cc "fesmu/contract/fesmu/campus/control/service/serviceconnect"
	d "fesmu/contract/fesmu/campus/dormitory/service"
	dc "fesmu/contract/fesmu/campus/dormitory/service/serviceconnect"
	p "fesmu/contract/fesmu/campus/portal"
	pc "fesmu/contract/fesmu/campus/portal/portalconnect"
	q "fesmu/contract/fesmu/campus/test/service"
	qc "fesmu/contract/fesmu/campus/test/service/serviceconnect"
	md "fesmu/contract/mdm/entity"
	mdm "fesmu/contract/mdm/service"
)

type testMDM struct{ directoryStub }

func (testMDM) StudentFetch(ctx context.Context, r *connect.Request[mdm.StudentFetchRequest]) (*connect.Response[mdm.StudentFetchResponse], error) {
	return connect.NewResponse(&mdm.StudentFetchResponse{Students: []*mdm.StudentWithUser{{
		Student: &md.Student{Id: 123, UserId: 42, Status: 1, Group: "20309", RecordBook: "2024139"},
		User:    &md.User{Id: 42, Uuid: "known"},
	}}}), nil
}

func (testMDM) UserFetchByID(ctx context.Context, r *connect.Request[mdm.UserFetchByIDRequest]) (*connect.Response[mdm.UserFetchByIDResponse], error) {
	id := r.Msg.Id
	return connect.NewResponse(&mdm.UserFetchByIDResponse{Profile: &md.UserFull{User: &md.User{Id: id, Uuid: "known"}, Student: &md.Student{Id: 123, UserId: id, Status: 1, RecordBook: "2024139", Group: "20309"}}}), nil
}

func campusTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	return campusMigratedDB(t, 0)
}

func campusMigratedDB(t *testing.T, version int64) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("CAMPUS_TEST_DSN")
	if dsn == "" {
		t.Skip("set CAMPUS_TEST_DSN to an isolated PostgreSQL instance")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { pool.Close() })
	pool.SetMaxOpenConns(1)
	schema := fmt.Sprintf("campus_test_%d", time.Now().UnixNano())
	if err = db.Exec("CREATE SCHEMA " + schema).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Exec("DROP SCHEMA " + schema + " CASCADE") })
	if err = db.Exec("SET search_path TO " + schema).Error; err != nil {
		t.Fatal(err)
	}
	goose.SetBaseFS(api.MigrationsFS)
	t.Cleanup(func() { goose.SetBaseFS(nil) })
	if err = goose.SetDialect("postgres"); err != nil {
		t.Fatal(err)
	}
	if version > 0 {
		err = goose.UpTo(pool, "migrations/infrastructure", version)
	} else {
		err = goose.Up(pool, "migrations/infrastructure")
	}
	if err != nil {
		t.Fatal(err)
	}
	return db
}

// Execute the actual migration chain in a dedicated schema and call the HTTP
// handlers with a synthetic identity. No connection to a university MDM.
func TestPostgresPortal(t *testing.T) {
	db := campusTestDB(t)
	m := &Module{db: db, mdm: testMDM{}}
	mux := http.NewServeMux()
	m.Mount(mux, connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, r connect.AnyRequest) (connect.AnyResponse, error) {
			return next(auth.WithUser(ctx, &auth.User{UUID: "known", Roles: []string{auth.RoleStudent}, Permissions: []string{"test.manage", "dormitory.manage", "dormitory.register", "deanery.fetch", "clinic.content_manage"}}), r)
		}
	})))
	server := httptest.NewServer(mux)
	defer server.Close()
	ctx := context.Background()
	portal := pc.NewPortalServiceClient(server.Client(), server.URL)
	dorm := dc.NewDormitoryServiceClient(server.Client(), server.URL)
	tests := qc.NewTestServiceClient(server.Client(), server.URL)
	_, err := portal.ResidenceSave(ctx, connect.NewRequest(&p.ResidenceRequest{Residence: &md.Dormitory{UserId: 42, Building: 3, Room: "305"}}))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Add(10 * time.Hour)
	next := time.Date(now.Year(), now.Month()+1, 10, 0, 0, 0, 0, time.UTC)
	_, err = dorm.RegistrationCreate(ctx, connect.NewRequest(&d.RegistrationCreateRequest{DutyDate: timestamppb.New(next)}))
	if err != nil {
		t.Fatal(err)
	}
	calendar, err := dorm.RegistrationCalendar(ctx, connect.NewRequest(&d.RegistrationCalendarRequest{}))
	if err != nil || len(calendar.Msg.Slots) != 1 || calendar.Msg.Slots[0].Floor != 3 {
		t.Fatalf("calendar %v %v", calendar, err)
	}
	created, err := tests.TestCreate(ctx, connect.NewRequest(&q.TestCreateRequest{Type: 1, Title: "Контроль", Subject: "Анатомия", Discipline: 1, Faculty: 20, Course: 3, Questions: []*q.TestQuestionInput{{Prompt: "Вопрос", Options: []*q.TestOptionInput{{Text: "Да", IsCorrect: true}, {Text: "Нет"}}}}}))
	if err != nil {
		t.Fatal(err)
	}
	id := created.Msg.Test.Id
	if _, err = portal.LessonAdd(ctx, connect.NewRequest(&p.LessonRequest{})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("reader changed grades: %v", err)
	}
	grades, err := portal.Grades(ctx, connect.NewRequest(&p.StudentsRequest{}))
	if err != nil || len(grades.Msg.Students) != 1 {
		t.Fatalf("grades %v %v", grades, err)
	}
	content := cc.NewContentServiceClient(server.Client(), server.URL)
	collection, title := strings.Repeat("Я", 80), strings.Repeat("Я", 300)
	for _, values := range []struct {
		collection, title string
		want              connect.Code
	}{
		{collection, title, 0},
		{collection + "Я", title, connect.CodeInvalidArgument},
		{collection, title + "Я", connect.CodeInvalidArgument},
	} {
		_, err := content.ContentSave(ctx, connect.NewRequest(&clinic.ContentSaveRequest{Collection: values.collection, Title: values.title, Slug: fmt.Sprintf("length-%d-%d", len(values.collection), len(values.title))}))
		if values.want == 0 && err != nil || values.want != 0 && connect.CodeOf(err) != values.want {
			t.Fatalf("clinic text lengths: %v, want %v", err, values.want)
		}
	}
	draft, err := content.ContentSave(ctx, connect.NewRequest(&clinic.ContentSaveRequest{Collection: "news", Title: "Новость", Slug: "example", DataJson: `{"body":"OK"}`}))
	if err != nil {
		t.Fatal(err)
	}
	public, err := content.PublicContentList(ctx, connect.NewRequest(&clinic.PublicContentListRequest{Collection: "news"}))
	if err != nil || len(public.Msg.Entries) != 0 {
		t.Fatalf("draft visible: %v %v", public, err)
	}
	_, err = content.ContentPublish(ctx, connect.NewRequest(&clinic.ContentPublishRequest{Id: draft.Msg.Entry.Id, Published: true}))
	if err != nil {
		t.Fatal(err)
	}
	public, err = content.PublicContentList(ctx, connect.NewRequest(&clinic.PublicContentListRequest{Collection: "news"}))
	if err != nil || len(public.Msg.Entries) != 1 {
		t.Fatalf("published: %v %v", public, err)
	}
	update := &clinic.ContentSaveRequest{Id: draft.Msg.Entry.Id, Collection: "news", Slug: "example", Title: "Обновление", DataJson: `{"body":"update"}`}
	saved, err := content.ContentSave(ctx, connect.NewRequest(update))
	if err != nil || saved.Msg.Entry.Status != ce.ContentStatus_CONTENT_STATUS_PUBLISHED || saved.Msg.Entry.PublishedAt == 0 || saved.Msg.Entry.CreatedAt != draft.Msg.Entry.CreatedAt {
		t.Fatalf("published entry after edit: %v %v", saved, err)
	}
	publicMux := http.NewServeMux()
	m.Mount(publicMux)
	reader := httptest.NewServer(publicMux)
	defer reader.Close()
	guest := cc.NewContentServiceClient(reader.Client(), reader.URL)
	slug := connect.NewRequest(&clinic.PublicContentFetchBySlugRequest{Collection: "news", Slug: "example"})
	if item, err := guest.PublicContentFetchBySlug(ctx, slug); err != nil || item.Msg.Entry.Id != draft.Msg.Entry.Id {
		t.Fatalf("reading published item: %v %v", item, err)
	}
	if _, err = guest.ContentList(ctx, connect.NewRequest(&clinic.ContentListRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("anonymous management: %v", err)
	}
	if _, err = content.ContentPublish(ctx, connect.NewRequest(&clinic.ContentPublishRequest{Id: draft.Msg.Entry.Id, Published: false})); err != nil {
		t.Fatal(err)
	}
	if _, err = guest.PublicContentFetchBySlug(ctx, slug); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("unpublished item visible: %v", err)
	}
	if _, err = content.ContentDelete(ctx, connect.NewRequest(&clinic.ContentDeleteRequest{Id: update.Id})); err != nil {
		t.Fatal(err)
	}
	if _, err = content.ContentSave(ctx, connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("update after delete: %v", err)
	}
	if _, err = content.ContentPublish(ctx, connect.NewRequest(&clinic.ContentPublishRequest{Id: update.Id, Published: true})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("publish after delete: %v", err)
	}
	if _, err = tests.PublicStudentSessionsList(ctx, connect.NewRequest(&q.PublicStudentSessionsListRequest{RecordBook: "2024001"})); err == nil {
		t.Fatal("accepted another student's record book")
	}
	doc, err := tests.TestQuestionDocumentGenerate(ctx, connect.NewRequest(&q.TestQuestionDocumentGenerateRequest{TestId: id}))
	if err != nil {
		t.Fatal(err)
	}
	file, err := portal.Download(ctx, connect.NewRequest(&p.DownloadRequest{Id: doc.Msg.File.Id}))
	if err != nil || len(file.Msg.Content) < 2 || string(file.Msg.Content[:2]) != "PK" {
		t.Fatalf("DOCX: %v", err)
	}
	issued, err := tests.TestSessionIssue(ctx, connect.NewRequest(&q.TestSessionIssueRequest{TestId: id, Mode: 2, TargetScope: 1, DurationMinutes: 10}))
	if err != nil {
		t.Fatal(err)
	}
	started, err := tests.AttemptStart(ctx, connect.NewRequest(&q.AttemptStartRequest{SessionId: issued.Msg.Session.Id, RulesAccepted: true}))
	if err != nil {
		t.Fatal(err)
	}
	attempt := started.Msg.Attempt
	item := attempt.Questions[0]
	option := item.Options[0].Id
	_, err = tests.AttemptAnswerSave(ctx, connect.NewRequest(&q.AttemptAnswerSaveRequest{AttemptId: attempt.Id, QuestionId: item.Id, OptionIds: []int64{option}}))
	if err != nil {
		t.Fatal(err)
	}
	_, err = tests.AttemptSubmit(ctx, connect.NewRequest(&q.AttemptSubmitRequest{AttemptId: attempt.Id, Answers: []*q.AttemptAnswerInput{{QuestionId: item.Id, OptionId: option}}}))
	if err != nil {
		t.Fatal(err)
	}

	report, err := tests.SessionResultsDocumentGenerate(ctx, connect.NewRequest(&q.SessionDocumentGenerateRequest{SessionId: issued.Msg.Session.Id}))
	if err != nil || report.Msg.File.FileSize < 100 {
		t.Fatalf("session report %v %v", report, err)
	}
}

func TestCampusDutyUpgrade(t *testing.T) {
	for _, moved := range []bool{false, true} {
		t.Run(fmt.Sprintf("moved=%t", moved), func(t *testing.T) {
			db := campusMigratedDB(t, 20261215120000)
			pool, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			if err = db.Exec("INSERT INTO campus_residences(user_id, building, room) VALUES (42, 3, '305')").Error; err != nil {
				t.Fatal(err)
			}
			if err = db.Exec("INSERT INTO dormitory_registrations(user_id, duty_date) VALUES (42, CURRENT_DATE - 10), (42, CURRENT_DATE + 10)").Error; err != nil {
				t.Fatal(err)
			}
			if err = db.Exec("UPDATE campus_residences SET room = '306' WHERE user_id = 42").Error; err != nil {
				t.Fatal(err)
			}
			if moved {
				if err = db.Exec("UPDATE campus_residences SET room = '407' WHERE user_id = 42").Error; err != nil {
					t.Fatal(err)
				}
				if err = goose.Up(pool, "migrations/infrastructure"); err == nil {
					t.Fatal("migration silently assigned a new room to a past duty")
				}
				if db.Migrator().HasColumn("dormitory_registrations", "room") {
					t.Fatal("partial upgrade")
				}
				if err = db.Exec("UPDATE campus_residences SET room = '306' WHERE user_id = 42").Error; err != nil {
					t.Fatal(err)
				}
			}
			if err = goose.Up(pool, "migrations/infrastructure"); err != nil {
				t.Fatal(err)
			}
			var matches int
			if err = db.Raw("SELECT count(*) FROM dormitory_registrations WHERE user_id = 42 AND building = 3 AND room IS NULL AND floor = 3 AND duty_date = CURRENT_DATE - 10").Scan(&matches).Error; err != nil || matches != 1 {
				t.Fatalf("historical duty: %d, %v", matches, err)
			}
			if err = db.Raw("SELECT count(*) FROM dormitory_registrations WHERE user_id = 42 AND building = 3 AND room = 306 AND floor = 3 AND duty_date = CURRENT_DATE + 10").Scan(&matches).Error; err != nil || matches != 1 {
				t.Fatalf("future duty: %d, %v", matches, err)
			}
			if err = db.Exec("INSERT INTO dormitory_registrations(user_id,building,floor,duty_date) VALUES(43,3,4,CURRENT_DATE)").Error; err == nil {
				t.Fatal("accepted a new duty without a room")
			}
		})
	}
}
