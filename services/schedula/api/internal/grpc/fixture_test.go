package grpc_test

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"dvgmu/schedula"
	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	rpc "fesmu/contract/schedula/service"
	"fesmu/contract/schedula/service/serviceconnect"
)

type directoryHandler interface {
	mdmconnect.UserServiceHandler
	mdmconnect.UserDirectoryServiceHandler
}

func startTestDirectory(t *testing.T, directory directoryHandler) (mdmconnect.UserServiceClient, mdmconnect.UserDirectoryServiceClient) {
	t.Helper()
	mux := http.NewServeMux()
	mux.Handle(mdmconnect.NewUserServiceHandler(directory))
	mux.Handle(mdmconnect.NewUserDirectoryServiceHandler(directory))
	mdm := httptest.NewServer(mux)
	t.Cleanup(mdm.Close)
	users := mdmconnect.NewUserServiceClient(mdm.Client(), mdm.URL)
	profiles := mdmconnect.NewUserDirectoryServiceClient(mdm.Client(), mdm.URL)
	return users, profiles
}

func startScheduleServer(t *testing.T, db *gorm.DB, directory testDirectory, token string, configure ...func(*service.Service)) (serviceconnect.SchedulaServiceClient, func()) {
	t.Helper()
	users, profiles := startTestDirectory(t, directory)
	svc := service.New(storage.New(db), time.UTC, grpc.Students(profiles), "term")
	for _, apply := range configure {
		apply(svc)
	}
	client, server := startTestRPC(t, svc, token, users, profiles)
	return client, server.Close
}

func startTestRPC(t *testing.T, svc *service.Service, token string, users mdmconnect.UserServiceClient, profiles mdmconnect.UserDirectoryServiceClient) (serviceconnect.SchedulaServiceClient, *httptest.Server) {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, users, profiles, log),
		grpc.RequestLimits(), connect.WithInterceptors(grpc.Authenticate(token, users, profiles)))
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL), server
}

func headersFor(token string) func(string) map[string]string {
	return func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
}

func baseTestCatalog() *pb.Catalog {
	return &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Осенний семестр", DateFrom: "2026-09-01", DateTo: "2027-01-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Внутренние болезни"}},
		Sites:    []*pb.Site{{Id: "main", Name: "Главный корпус", Address: "Адрес"}},
		Rooms:    []*pb.Room{{Id: "a214", Site: &pb.Site{Id: "main"}, Name: "Аудитория 214", Capacity: 30, Equipment: []string{"Проектор"}, OpensAt: 480, ClosesAt: 1140}},
	}
}

func assignPlacedInstructor(t *testing.T, client serviceconnect.SchedulaServiceClient, headers map[string]string, id, date string) int32 {
	t.Helper()
	view, err := client.ScheduleFetch(t.Context(), signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: date, DateTo: date}, IncludeDrafts: true,
	}, headers))
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(view.Msg.Events, func(event *pb.Event) bool { return event.Id == id })
	if i < 0 {
		t.Fatalf("placed draft %s not found on %s", id, date)
	}
	event := view.Msg.Events[i]
	if event.Details.InstructorId != "" {
		t.Fatalf("draft already has an instructor: %v", event)
	}
	event.Details.InstructorId = "teacher"
	saved, err := client.EventSave(t.Context(), signed(&rpc.EventSaveRequest{
		Id: event.Id, Revision: event.Revision, Details: event.Details,
	}, headers))
	if err != nil || len(saved.Msg.Events) != 1 || saved.Msg.Events[0].Details.InstructorId != "teacher" {
		t.Fatalf("assign instructor to placed event: %v, %v", saved, err)
	}
	return saved.Msg.Events[0].Revision
}

func signed[T any](msg *T, headers map[string]string) *connect.Request[T] {
	req := connect.NewRequest(msg)
	for key, value := range headers {
		req.Header().Set(key, value)
	}
	return req
}

type testDirectory struct {
	sharedTeaching bool
	mdmconnect.UnimplementedUserServiceHandler
	mdmconnect.UnimplementedUserDirectoryServiceHandler
	teacherLookups           *atomic.Int32
	testingRevoked           *atomic.Bool
	studentFacetsUnavailable *atomic.Bool
	transferReviewRevoked    *atomic.Bool
	replacementDepartment    mdmenum.UserEmployeeDepartment
}

func (d testDirectory) UserFetchByUUID(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	if req.Msg.Uuid == "teacher" && d.teacherLookups != nil {
		d.teacherLookups.Add(1)
	}
	roles := map[string]mdmenum.UserRole{
		"staff":     mdmenum.UserRole_USER_ROLE_STAFF,
		"student-2": mdmenum.UserRole_USER_ROLE_STUDENT,
		"teacher-2": mdmenum.UserRole_USER_ROLE_TEACHER,
		"admin":     mdmenum.UserRole_USER_ROLE_ADMIN, "student": mdmenum.UserRole_USER_ROLE_STUDENT, "teacher": mdmenum.UserRole_USER_ROLE_TEACHER,
	}
	permissions := map[string][]string{
		"tester":           {"schedule_testing.fetch"},
		"scheduler":        {"schedule_drafts.post"},
		"plan-reader":      {"schedule_drafts.fetch"},
		"scheduler-2":      {"schedule_drafts.post"},
		"room-reader":      {"infrastructure.fetch"},
		"room-editor":      {"infrastructure.post"},
		"catalog-editor":   {"schedule_catalog.post"},
		"head":             {"schedule_assignments.post"},
		"head-colleague":   {"schedule_assignments.post"},
		"foreign-head":     {"schedule_assignments.post"},
		"publisher":        {"schedule_publication.post"},
		"reviewer":         {"schedule_changes.post"},
		"legacy-editor":    {"schedule.post"},
		"classroom-editor": {"computer_classes.post"},
		"kafedra-reviewer": {"schedule_transfer_review.post"},
		"other-kafedra":    {"schedule_transfer_review.post"},
		"deanery-reviewer": {"schedule_transfer_review.post"},
		"other-deanery":    {"schedule_transfer_review.post"},
	}
	departments := map[string][]mdmenum.UserEmployeeDepartment{
		"head":             {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"head-colleague":   {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"foreign-head":     {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY},
		"teacher":          {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"kafedra-reviewer": {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"other-kafedra":    {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY},
		"deanery-reviewer": {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA},
		"other-deanery":    {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_PEDIATRICHESKOGO_FAKULTETA},
	}
	if d.replacementDepartment != 0 {
		departments["teacher-2"] = []mdmenum.UserEmployeeDepartment{d.replacementDepartment}
	}
	role := roles[req.Msg.Uuid]
	if len(permissions[req.Msg.Uuid]) != 0 {
		role = mdmenum.UserRole_USER_ROLE_STAFF
	}
	if req.Msg.Uuid == "tester" && d.testingRevoked != nil && d.testingRevoked.Load() {
		delete(permissions, "tester")
	}
	if req.Msg.Uuid == "kafedra-reviewer" && d.transferReviewRevoked != nil && d.transferReviewRevoked.Load() {
		delete(permissions, "kafedra-reviewer")
	}
	var headed []mdmenum.UserEmployeeDepartment
	if req.Msg.Uuid == "head" || req.Msg.Uuid == "foreign-head" {
		headed = departments[req.Msg.Uuid]
	}
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{HeadedDepartments: headed, User: &mdmentity.User{
		Id: 1, Uuid: req.Msg.Uuid, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{role},
	}, EffectivePermissions: permissions[req.Msg.Uuid], Departments: departments[req.Msg.Uuid]}), nil
}

func (d testDirectory) UserDirectoryFetch(_ context.Context, req *connect.Request[mdm.UserDirectoryFetchRequest]) (*connect.Response[mdm.UserDirectoryFetchResponse], error) {
	if req.Msg.ProfileKind == "student" {
		if req.Msg.IncludeFacets && req.Msg.ActiveStudentsOnly && req.Msg.Limit == 1 {
			if d.studentFacetsUnavailable != nil && d.studentFacetsUnavailable.Load() {
				return nil, connect.NewError(connect.CodeUnavailable, errors.New("student counts unavailable"))
			}
			return connect.NewResponse(&mdm.UserDirectoryFetchResponse{ProfileKind: "student", StudentFacets: []*mdm.UserDirectoryStudentFacet{
				{Group: "402", Course: 4, Count: 12, FacultyCode: 20, FacultyName: "Педиатрический ф."},
				{Group: "301", Course: 3, Count: 12, FacultyCode: 10, FacultyName: "Лечебный ф."},
				{Group: "301", Course: 3, Count: 8, FacultyCode: 10, FacultyName: "Лечебный ф."},
				{Group: "", Count: 1},
			}}), nil
		}
		var id string
		switch {
		case req.Msg.Limit == 2 && req.Msg.StudentGroup == "301" && req.Msg.ActiveStudentsOnly:
			id = map[string]string{"1024001": "student", "1024002": "student-2"}[req.Msg.RecordBook]
		case req.Msg.Limit == 1 && len(req.Msg.UserUuids) == 1 && req.Msg.ActiveStudentsOnly:
			id = req.Msg.UserUuids[0]
		default:
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("expected a scoped active enrollment lookup"))
		}
		result := &mdm.UserDirectoryFetchResponse{ProfileKind: "student"}
		if id == "student" || id == "student-2" {
			entry := &mdm.UserDirectoryEntry{Uuid: id, Students: []*mdm.UserDirectoryStudent{{Group: " 301 "}}}
			if id == "student" && req.Msg.StudentGroup == "" {
				entry.Students = append(entry.Students, &mdm.UserDirectoryStudent{Group: "402", Status: mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED})
			}
			result.Users = []*mdm.UserDirectoryEntry{entry}
		}
		return connect.NewResponse(result), nil
	}
	if d.sharedTeaching && req.Msg.ProfileKind == "employee" && req.Msg.Role == mdmenum.UserRole_USER_ROLE_TEACHER && req.Msg.UserStatus == mdmenum.UserStatus_USER_STATUS_ACTIVE {
		result := &mdm.UserDirectoryFetchResponse{ProfileKind: "employee"}
		for _, id := range []string{"teacher", "teacher-2"} {
			if len(req.Msg.UserUuids) == 0 || slices.Contains(req.Msg.UserUuids, id) {
				result.Users = append(result.Users, &mdm.UserDirectoryEntry{Uuid: id, FullName: id, Employees: []*mdm.UserDirectoryEmployee{{Department: mdmenum.UserEmployeeDepartment(plannerDepartment)}}})
			}
		}
		return connect.NewResponse(result), nil
	}
	if ids := req.Msg.UserUuids; (len(ids) != 0 && (len(ids) != 1 || ids[0] != "teacher")) || req.Msg.ProfileKind != "employee" ||
		req.Msg.Role != mdmenum.UserRole_USER_ROLE_TEACHER || req.Msg.UserStatus != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("expected a scoped instructor lookup"))
	}
	return connect.NewResponse(&mdm.UserDirectoryFetchResponse{Users: []*mdm.UserDirectoryEntry{{Uuid: "teacher", FullName: "Иванов Михаил", Employees: []*mdm.UserDirectoryEmployee{{Department: mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII}}}}}), nil
}

func testDatabase(t *testing.T) *gorm.DB {
	t.Helper()
	db, _ := testDatabaseWithReconnect(t)
	return db
}

func testDatabaseWithReconnect(t *testing.T) (*gorm.DB, func() *gorm.DB) {
	t.Helper()
	dsn := os.Getenv("SCHEDULA_TEST_DSN")
	if dsn == "" {
		t.Skip("SCHEDULA_TEST_DSN is not set")
	}
	open := func(dsn string) *gorm.DB {
		t.Helper()
		db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Discard, TranslateError: true})
		if err != nil {
			t.Fatal(err)
		}
		pool, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = pool.Close() })
		return db
	}
	base := open(dsn)
	schema := "schedula_test_" + strings.ToLower(rand.Text())
	if err := base.Exec("CREATE SCHEMA " + schema).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := base.Exec("DROP SCHEMA " + schema + " CASCADE").Error; err != nil {
			t.Error(err)
		}
	})
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	reopen := func() *gorm.DB { return open(u.String()) }
	db := reopen()
	if _, err := testMigrations(t, db).Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	return db, reopen
}

func testMigrations(t *testing.T, db *gorm.DB) *goose.Provider {
	t.Helper()
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	files, err := fs.Sub(schedula.MigrationsFS, "migrations")
	if err != nil {
		t.Fatal(err)
	}
	migrations, err := goose.NewProvider(goose.DialectPostgres, pool, files)
	if err != nil {
		t.Fatal(err)
	}
	return migrations
}

type workloadFixture struct {
	serviceconnect.SchedulaServiceClient
	db                       *gorm.DB
	as                       func(string) map[string]string
	studentFacetsUnavailable atomic.Bool
}

func newWorkloadFixture(t *testing.T, configure ...func(*service.Service)) *workloadFixture {
	t.Helper()
	token := rand.Text()
	f := &workloadFixture{db: testDatabase(t), as: headersFor(token)}
	directory := testDirectory{studentFacetsUnavailable: &f.studentFacetsUnavailable}
	f.SchedulaServiceClient, _ = startScheduleServer(t, f.db, directory, token, configure...)
	_, err := f.CatalogSave(t.Context(), signed(&rpc.CatalogSaveRequest{Catalog: baseTestCatalog()}, f.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *workloadFixture) saveWorkload(ctx context.Context, item *rpc.WorkloadItem) (*connect.Response[rpc.WorkloadSaveResponse], error) {
	return f.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: item}, f.as("scheduler")))
}
