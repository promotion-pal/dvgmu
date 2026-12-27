package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"dvgmu/tasks"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

const testActor = "00000000-0000-4000-8000-000000000001"
const testUser = "00000000-0000-4000-8000-000000000002"

func TestTaskGrantValidation(t *testing.T) {
	now := time.Now()
	for _, role := range []string{"view", "assigner", "executor", "registrar", "priority_editor", "deadline_editor", "registry_reader", "registry_export"} {
		input := accessChange{GrantTarget: GrantTarget{GroupID: 1, Scope: "1", Role: role}}
		if !input.valid(now) {
			t.Fatal(role)
		}
		input.ExpiresAt = &now
		if input.valid(now) {
			t.Fatal("accepted expired grant")
		}
	}
	for _, input := range []accessChange{
		{GrantTarget: GrantTarget{UserUUID: testUser, Scope: "it", Role: "view"}, Reason: "   "},
		{GrantTarget: GrantTarget{GroupID: 1, UserUUID: testUser, Scope: "1", Role: "assigner"}, Reason: "test"},
		{GrantTarget: GrantTarget{GroupID: 1, Scope: "01", Role: "executor"}},
		{GrantTarget: GrantTarget{GroupID: 1, Scope: "1", Role: "unknown"}},
		{GrantTarget: GrantTarget{Scope: "it", Role: "view"}},
	} {
		if input.valid(now) {
			t.Fatalf("unexpected valid input: %+v", input)
		}
	}
	handler := &groupAccess{resolve: func(context.Context, http.Header) (access.Applicant, error) {
		return access.Applicant{ID: testUser}, nil
	}}
	for _, method := range []string{"GET", "POST"} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(method, "/task-group-access", nil))
		if res.Code != http.StatusForbidden {
			t.Fatalf("non-admin %s: %d", method, res.Code)
		}
	}
}

func TestTaskAccessSources(t *testing.T) {
	dsn := os.Getenv("TASKS_TEST_DSN")
	if dsn == "" {
		t.Skip("set TASKS_TEST_DSN to run PostgreSQL access tests")
	}
	db, err := gorm.Open(postgres.Open(dsn))
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	tx := db.Begin()
	defer tx.Rollback()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(tx.Exec("CREATE SCHEMA tasks_access_test; SET LOCAL search_path TO tasks_access_test").Error)
	files, err := tasks.MigrationsFS.ReadDir("db/migrations/task")
	check(err)
	for _, f := range files {
		data, err := tasks.MigrationsFS.ReadFile("db/migrations/task/" + f.Name())
		check(err)
		up, _, _ := strings.Cut(string(data), "-- +goose Down")
		check(tx.Exec(up).Error)
	}
	mdm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/internal/v1/groups":
			fmt.Fprint(w, `{"groups":[{"id":"7"}]}`)
		case "/internal/v1/groups/7/members":
			fmt.Fprintf(w, `{"userUuids":[%q]}`, testUser)
		default:
			w.WriteHeader(404)
		}
	}))
	defer mdm.Close()
	handler := &groupAccess{
		db: tx, url: mdm.URL,
		resolve: func(context.Context, http.Header) (access.Applicant, error) {
			return access.Applicant{ID: testActor, IsAdmin: true}, nil
		},
		active: func(context.Context, string) error { return nil },
	}
	update := func(body string, status int) {
		t.Helper()
		req := httptest.NewRequest("POST", "/task-group-access", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != status {
			t.Fatalf("%s: got %d, want %d", body, res.Code, status)
		}
	}
	read := func() accessDetails {
		t.Helper()
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest("GET", "/task-group-access?details=1", nil))
		var details accessDetails
		check(json.Unmarshal(res.Body.Bytes(), &details))
		return details
	}
	batch := func(queue string, remove bool) string {
		return fmt.Sprintf(`{"changes":[{"scope":"1","role":"executor","userUuid":%q,"reason":"Тест","remove":%t},{"scope":%q,"role":"view","userUuid":%q,"reason":"Тест","remove":%t}]}`, testUser, remove, queue, testUser, remove)
	}
	update(batch("unknown", false), 400)
	check(tx.Exec("INSERT INTO directions(code,name) VALUES ('another','Другой отдел')").Error)
	check(tx.Exec("INSERT INTO queues(code,name,direction_id) SELECT 'another','Другая очередь',id FROM directions WHERE code='another'").Error)
	update(batch("another", false), 400)
	update(fmt.Sprintf(`{"directionId":"1","changes":[{"scope":"another","role":"view","userUuid":%q,"reason":"Тест"}]}`, testUser), 400)
	if len(read().Exceptions) != 0 {
		t.Fatal("partial access after invalid queue")
	}
	update(batch("cert-common", false), 204)
	if len(read().Exceptions) != 2 {
		t.Fatal("missing batch grants")
	}
	update(batch("cert-common", true), 204)
	if len(read().Exceptions) != 0 {
		t.Fatal("batch revoke failed")
	}
	update(`{"scope":"cert-common","role":"view","groupId":"99"}`, 404)
	update(`{"scope":"cert-common","role":"view","groupId":"7"}`, 204)
	for _, role := range []string{"assigner", "executor", "registrar", "priority_editor", "deadline_editor", "registry_reader", "registry_export"} {
		update(fmt.Sprintf(`{"scope":"1","role":%q,"groupId":"7"}`, role), 204)
	}
	ctx := context.Background()
	check(tx.Exec("INSERT INTO tasks(uuid, number, title, created_at, updated_at, direction_id, queue_id) VALUES(?, '1','Test',now(),now(),1,'cert-common')", testActor).Error)
	taskStore := storage.NewTaskStorage(tx)
	roster, err := taskStore.ListAssignmentRoster(ctx, testActor, testUser, "", 10)
	check(err)
	if len(roster) != 1 || roster[0] != testUser {
		t.Fatalf("group executor missing from roster: %v", roster)
	}
	_, err = taskStore.Assign(ctx, testActor, testUser, testUser, 1, false, "", handler.active)
	check(err)
	update(fmt.Sprintf(`{"scope":"1","role":"executor","userUuid":%q,"reason":"Замещение"}`, testUser), 204)
	details := read()
	if len(details.Effective) != 9 || len(details.Groups) != 8 || len(details.Exceptions) != 1 ||
		details.Exceptions[0].GrantedBy != testActor || details.Exceptions[0].Reason != "Замещение" ||
		details.Exceptions[0].Source != "individual" || details.Groups[0].GroupID != 7 || !details.Groups[0].Synced {
		t.Fatalf("missing source: %+v", details)
	}
	rights := func(execute, view bool) {
		t.Helper()
		actual, err := storage.NewTaskStorage(tx).Access(ctx, testUser)
		check(err)
		if actual.CanExecute != execute || actual.CanViewQueues != view {
			t.Fatalf("unexpected access: %+v", actual)
		}
	}
	update(`{"scope":"1","role":"executor","groupId":"7","remove":true}`, 204)
	rights(true, true)
	registry, err := taskStore.Access(ctx, testUser)
	check(err)
	if !registry.CanViewRegistry || !registry.CanExportRegistry {
		t.Fatal("missing registry grants")
	}
	check(handler.reconcile(ctx))
	check(tx.Exec("UPDATE direction_access SET expires_at=now()").Error)
	check(storage.NewDirectionStorage(tx).GrantAccess(ctx, models.DirectionAccess{DirectionID: 1, Role: models.DirectionExecutor, UserUUID: testUser}))
	rights(false, true)
	details = read()
	if !details.Exceptions[0].Expired || details.Exceptions[0].Reason != "Замещение" {
		t.Fatalf("legacy RPC changed expired exception: %+v", details.Exceptions)
	}
	update(`{"scope":"1","role":"executor","groupId":"7"}`, 204)
	check(tx.Exec("UPDATE task_group_members SET valid_until=now(); UPDATE task_group_sync SET valid_until=now()").Error)
	check(handler.reconcile(ctx))
	var assigned int64
	check(tx.Table("tasks").Where("assignee_uuid=?", testUser).Count(&assigned).Error)
	if assigned != 1 {
		t.Fatal("lost assignment during sync failure")
	}
	rights(false, false)
	registry, err = taskStore.Access(ctx, testUser)
	check(err)
	if registry.CanViewRegistry || registry.CanExportRegistry {
		t.Fatal("expired registry grants still effective")
	}
	if len(read().Effective) != 0 {
		t.Fatal("expired membership still effective")
	}
	update(`{"scope":"1","role":"executor","groupId":"7","remove":true}`, 204)
	check(handler.reconcile(ctx))
	check(tx.Table("tasks").Where("assignee_uuid IS NULL").Count(&assigned).Error)
	if assigned != 1 {
		t.Fatal("assignment survived revocation of the final source")
	}
	queue := storage.NewQueueStorage(tx)
	check(queue.GrantAccess(ctx, models.QueueViewPermission, "cert-common", testUser))
	rights(false, true)
	if read().Exceptions[1].Source != "legacy" {
		t.Fatal("missing legacy source")
	}
	update(fmt.Sprintf(`{"scope":"cert-common","role":"view","userUuid":%q,"reason":"Подмена"}`, testUser), 204)
	check(tx.Exec("UPDATE queue_view_access SET expires_at=now()").Error)
	check(queue.GrantAccess(ctx, models.QueueViewPermission, "cert-common", testUser))
	rights(false, false)
}
