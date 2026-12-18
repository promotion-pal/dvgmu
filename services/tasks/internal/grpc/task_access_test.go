package grpc

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"fesmu/authsession"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	api "fesmu/contract/tasks/service"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type accessProfiles struct {
	mdmconnect.UnimplementedUserServiceHandler
	roles       map[string][]mdmenum.UserRole
	departments map[string][]mdmenum.UserEmployeeDepartment
}

func (m accessProfiles) UserFetchByUUID(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{Departments: m.departments[req.Msg.Uuid], User: &mdmentity.User{
		Uuid: req.Msg.Uuid, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: m.roles[req.Msg.Uuid],
	}}), nil
}

func taskAccessDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("TASKS_TEST_DSN")
	if dsn == "" {
		t.Skip("set TASKS_TEST_DSN to a test PostgreSQL database")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sqlDB.Close() })
	sqlDB.SetMaxOpenConns(1)
	schema := "access_" + uuid.New().String()[:8]
	if err := db.Exec("CREATE SCHEMA " + schema).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Exec("DROP SCHEMA " + schema + " CASCADE").Error; err != nil {
			t.Error(err)
		}
	})
	if err := db.Exec("SET search_path TO " + schema).Error; err != nil {
		t.Fatal(err)
	}
	migrations, err := fs.Sub(tasks.MigrationsFS, "db/migrations/task")
	if err != nil {
		t.Fatal(err)
	}
	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = provider.Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	return db
}

func testTaskAuth(t *testing.T, profiles accessProfiles) (*access.ApplicantResolver, func(http.Header, string)) {
	t.Helper()
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle(mdmconnect.NewUserServiceHandler(profiles))
	mux.HandleFunc("/jwks", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, `{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"test","x":"%s"}]}`, base64.RawURLEncoding.EncodeToString(public))
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	verifier := authsession.NewVerifier(authsession.NewJWKS(server.URL+"/jwks"), "test", "fesmu", "fesmu_at")
	resolver := access.NewApplicantResolver(verifier, mdmconnect.NewUserServiceClient(server.Client(), server.URL), nil, slog.Default())
	authorize := func(h http.Header, id string) {
		token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, jwt.MapClaims{"sub": id, "iss": "test", "aud": "fesmu", "exp": time.Now().Add(time.Hour).Unix()})
		token.Header["kid"] = "test"
		raw, err := token.SignedString(private)
		if err != nil {
			t.Fatal(err)
		}
		h.Set("Cookie", "fesmu_at="+raw)
	}
	return resolver, authorize
}

func TestTaskAccess(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	student, executor, dispatcher, admin := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	profiles := accessProfiles{roles: map[string][]mdmenum.UserRole{
		student:    {mdmenum.UserRole_USER_ROLE_STUDENT},
		executor:   {mdmenum.UserRole_USER_ROLE_STUDENT, mdmenum.UserRole_USER_ROLE_STAFF},
		dispatcher: {mdmenum.UserRole_USER_ROLE_STAFF},
		admin:      {mdmenum.UserRole_USER_ROLE_ADMIN},
	}}
	resolver, authorize := testTaskAuth(t, profiles)
	store := storage.NewTaskStorage(db)
	controller := NewTaskController(service.NewTaskService(store, time.UTC, nil), resolver, slog.Default())
	queues := NewQueueController(service.NewQueueService(storage.NewQueueStorage(db)), resolver, slog.Default())
	dirs := []models.Direction{{Code: "a", Name: "A"}, {Code: "b", Name: "B"}}
	must(db.Create(&dirs).Error)
	must(db.Create(&[]models.Queue{{Code: "one", Name: "One"}, {Code: "two", Name: "Two"}}).Error)
	must(db.Create(&models.QueueViewAccess{QueueCode: "one", UserUUID: dispatcher}).Error)
	grant := models.DirectionAccess{DirectionID: dirs[0].ID, Role: models.DirectionExecutor, UserUUID: executor}
	must(db.Create(&grant).Error)
	must(db.Create(&models.DirectionAccess{DirectionID: dirs[0].ID, Role: models.DirectionAssigner, UserUUID: dispatcher}).Error)
	for i, q := range []string{"one", "two"} {
		task := models.Task{Title: q, Number: q, AuthorID: student, DirectionID: &dirs[i].ID, QueueID: &q, AssigneeUUID: &executor, RoutingOutcome: models.RouteMatched}
		must(db.Create(&task).Error)
	}
	for _, tc := range []struct {
		name, id              string
		execute, view, report bool
	}{
		{"student", student, false, false, false},
		{"student with executor grant", executor, true, false, false},
		{"dispatcher", dispatcher, false, true, true},
		{"admin without queues", admin, false, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			check := func(err error, allowed bool) {
				t.Helper()
				if allowed && err != nil || !allowed && connect.CodeOf(err) != connect.CodePermissionDenied {
					t.Fatalf("allowed=%v: %v", allowed, err)
				}
			}
			request := connect.NewRequest(&api.GetMyTaskAccessRequest{})
			authorize(request.Header(), tc.id)
			rights, err := controller.GetMyTaskAccess(ctx, request)
			if err != nil {
				t.Fatal(err)
			}
			if rights.Msg.CanExecute != tc.execute || rights.Msg.CanViewQueues != tc.view || rights.Msg.CanViewAnalytics != tc.report {
				t.Fatal(rights.Msg)
			}
			assigned := connect.NewRequest(&api.ListAssignedTasksRequest{})
			authorize(assigned.Header(), tc.id)
			list, err := controller.ListAssignedTasks(ctx, assigned)
			check(err, tc.execute)
			if tc.execute && (len(list.Msg.Tasks) != 1 || list.Msg.Tasks[0].Number != "one") {
				t.Fatal(list.Msg)
			}
			queueReq := connect.NewRequest(&api.ListMyQueuesRequest{})
			authorize(queueReq.Header(), tc.id)
			visible, err := queues.ListMyQueues(ctx, queueReq)
			check(err, tc.view)
			if tc.view && len(visible.Msg.Queues) != 1 {
				t.Fatal(visible.Msg)
			}
			report := connect.NewRequest(&api.GetTaskSlaSummaryRequest{})
			authorize(report.Header(), tc.id)
			summary, err := controller.GetTaskSlaSummary(ctx, report)
			check(err, tc.report)
			if tc.report {
				var expected int64
				if tc.view {
					expected = 1
				}
				if summary.Msg.TotalTasks != expected || int64(len(summary.Msg.Queues)) != expected {
					t.Fatal(summary.Msg)
				}
			}
		})
	}
	var task models.Task
	must(db.Where("number = ?", "one").Take(&task).Error)
	_, err := store.GetAssigned(ctx, executor, task.UUID)
	must(err)
	_, err = store.ListClarifications(ctx, executor, task.UUID, 0, 10)
	must(err)
	must(db.Delete(&grant).Error)
	_, err = store.Start(ctx, task.UUID, executor, task.Version)
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("revoked start: %v", err)
	}
	_, err = store.ChangeClarification(ctx, executor, task.UUID, task.Version, 0, "question")
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("revoked clarification: %v", err)
	}
	_, err = store.ListClarifications(ctx, executor, task.UUID, 0, 10)
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("revoked clarification list: %v", err)
	}
	_, err = store.ListClarifications(ctx, student, task.UUID, 0, 10)
	must(err)
	_, err = store.GetAssigned(ctx, executor, task.UUID)
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("revoked assignment: %v", err)
	}
	_, err = store.AddWorkNote(ctx, executor, task.UUID, task.Version, "note", "executor")
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("revoked note: %v", err)
	}
	_, err = store.GetMine(ctx, student, task.UUID)
	must(err)
}
