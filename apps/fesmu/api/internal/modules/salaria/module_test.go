package salaria

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	pb "fesmu/contract/fesmu/salaria/v1"
	"fesmu/contract/fesmu/salaria/v1/salariav1connect"
	"fesmu/contract/inboxdelivery"
	entity "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	"google.golang.org/protobuf/proto"
)

func TestGate(t *testing.T) {
	for _, m := range []*Module{NewLocal("prod", "", "test", "mdm", "", &auth.Interceptor{}),
		NewLocal("local", "", "", "mdm", "", &auth.Interceptor{}),
		NewLocal("local", "", "test", "", "", &auth.Interceptor{}),
		NewLocal("local", "", "test", "mdm", "", nil)} {
		if len(m.Mount(http.NewServeMux())) != 0 {
			t.Fatal("unexpected registration")
		}
	}
}

func testModule(db *sql.DB) *Module {
	return &Module{db: db, lookup: func(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
		id := req.Msg.Uuid
		role := en.UserRole_USER_ROLE_STAFF
		if id == "00000000-0000-4000-8000-000000000005" || id == "00000000-0000-4000-8000-000000000006" {
			role = en.UserRole_USER_ROLE_ADMIN
		}
		return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: &entity.User{Uuid: id, Roles: []en.UserRole{role}, Status: en.UserStatus_USER_STATUS_ACTIVE}}), nil
	}}
}

func profile(i int) context.Context {
	role := auth.RoleStaff
	if i == 5 || i == 6 {
		role = auth.RoleAdmin
	}
	return auth.WithUser(context.Background(), &auth.User{UUID: fmt.Sprintf("00000000-0000-4000-8000-%012d", i), Roles: []string{role}})
}

// The test owns a temporary schema in a separate database. Never reset fixtures.
func database(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("SALARIA_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable PostgreSQL; see dev/compose.salaria.yml")
	}
	root, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Close() })
	schema := fmt.Sprintf("test_salaria_%d", time.Now().UnixNano())
	if _, err = root.Exec("CREATE SCHEMA " + schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := root.Exec("DROP SCHEMA " + schema + " CASCADE"); err != nil {
			t.Error(err)
		}
	})
	db, err := sql.Open("pgx", dsn+" search_path="+schema)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	for _, file := range []string{
		"migrations/001.sql", "../../../../../../dev/salaria/seed.sql", "migrations/002.sql",
		"migrations/003.sql", "migrations/004.sql", "../../../../../../dev/salaria/payroll-access.sql", "migrations/005.sql",
		"migrations/006.sql", "migrations/007.sql", "migrations/008.sql", "migrations/009.sql", "migrations/010.sql", "migrations/011.sql", "migrations/012.sql", "migrations/013.sql", "migrations/014.sql", "migrations/015.sql",
	} {
		data, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec(string(data)); err != nil {
			t.Fatal(err)
		}
	}
	return db
}
func publish(id string, v uint32, amount int64) Event {
	return Event{Kind: "publish", Key: fmt.Sprintf("%s-%d", id, v), Person: "person-a", Assignment: "main", Unit: "nursing", Approved: true,
		Document: &pb.Document{Period: "2026-11", Id: id, Version: v, Job: "test", Department: "test",
			Slip: &pb.Payslip{Employee: "test", Add: proto.Int64(amount), Take: proto.Int64(0)}}}
}
func accept(t *testing.T, db *sql.DB, e Event, want string) {
	t.Helper()
	result, err := Apply(context.Background(), db, e)
	if err != nil || result != want {
		t.Fatalf("expected %s, got %s (%v)", want, result, err)
	}
}
func code(t *testing.T, err error, want connect.Code) {
	t.Helper()
	if err == nil || connect.CodeOf(err) != want {
		t.Fatalf("wanted %v, got %v", want, err)
	}
}
func TestOwnershipAndRevisions(t *testing.T) {
	db := database(t)
	m := testModule(db)
	a, b := publish("A", 1, 4000000), publish("B", 1, 2000000)
	b.Assignment = "second"
	b.Unit = "it"
	a = verified(t, db, a, "%PDF-fixture")
	b = verified(t, db, b, "%PDF-fixture")
	accept(t, db, a, "published")
	accept(t, db, b, "published")
	download := func(actor int, id string, v uint32) error {
		res, err := m.Download(profile(actor), connect.NewRequest(&pb.DownloadRequest{Period: "2026-11", Id: id, Version: v}))
		if err == nil && string(res.Msg.Pdf) != "%PDF-fixture" {
			t.Fatal("wrong PDF")
		}
		return err
	}
	for _, i := range []int{2, 3, 4} {
		code(t, download(i, "A", 1), connect.CodeNotFound)
	}
	code(t, download(5, "A", 1), connect.CodePermissionDenied)
	if err := download(1, "A", 1); err != nil {
		t.Fatal(err)
	}
	month := func(i int) *pb.MonthResponse {
		res, err := m.Month(profile(i), connect.NewRequest(&pb.MonthRequest{Period: "2026-11"}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	_, wrongLink := m.Month(profile(2), connect.NewRequest(&pb.MonthRequest{Period: "2026-11", Id: "A"}))
	code(t, wrongLink, connect.CodeNotFound)
	if len(month(2).Documents) != 0 {
		t.Fatal("crossed owners")
	}
	correction := verified(t, db, publish("A", 2, 4500000), "%PDF-v2")
	accept(t, db, correction, "corrected")
	accept(t, db, correction, "corrected")
	changed := publish("A", 2, 3100000)
	if _, err := Apply(context.Background(), db, changed); err == nil {
		t.Fatal("reused event key")
	}
	a.Key = "retry"
	accept(t, db, a, "stale")
	code(t, download(1, "A", 1), connect.CodeNotFound)
	docs := month(1).Documents
	if len(docs) != 2 || docs[0].Version != 2 || docs[1].Version != 1 || docs[0].Slip.GetAdd()+docs[1].Slip.GetAdd() != 6500000 || docs[0].Slip.Due != nil || docs[0].Slip.Take == nil {
		t.Fatal("changed totals or optional values")
	}
	_, analytics := salariav1connect.NewSalariaServiceHandler(m)
	for _, scope := range []struct {
		name, unit string
		actor      int
		add        int64
	}{
		{"university", "", 7, 6500000},
		{"department", "nursing", 8, 4500000},
	} {
		t.Run(scope.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				analytics.ServeHTTP(w, r.WithContext(profile(scope.actor)))
			}))
			defer server.Close()
			client := salariav1connect.NewSalariaServiceClient(server.Client(), server.URL)
			result, err := client.PayrollAnalyticsFetch(context.Background(), connect.NewRequest(&pb.PayrollAnalyticsRequest{
				Period: "2026-11", UnitId: scope.unit,
			}))
			if err != nil {
				t.Fatal(err)
			}
			november := result.Msg.Series[len(result.Msg.Series)-1]
			if november.Period != "2026-11" || november.GetUnit().GetId() != scope.unit ||
				november.GetAdd() != scope.add || november.GetEmployees() != 1 || len(result.Msg.Documents) != 0 {
				t.Fatalf("unexpected analytics after correction and stale replay: %v", result.Msg)
			}
		})
	}
	overview, err := m.Overview(profile(1), nil)
	if err != nil || len(overview.Msg.Notices) != 1 {
		t.Fatal("missing or duplicate notice", err)
	}
	var event inboxdelivery.Event
	if err := db.QueryRow("SELECT target FROM inbox_outbox WHERE (SELECT count(*) FROM inbox_outbox)=1").Scan(&event.Target); err != nil {
		t.Fatal("missing or duplicate inbox correction", err)
	}
	messages, err := m.alerts(t.Context(), event)
	if err != nil || len(messages) != 1 || messages[0].RecipientUuid != "00000000-0000-4000-8000-000000000001" || messages[0].TargetId != "A" || messages[0].Period != "2026-11" {
		t.Fatal(messages, err)
	}
	logs := connect.NewRequest(&pb.LogRequest{})
	audit, err := m.Audit(profile(4), logs)
	if err != nil || len(audit.Msg.Entries) != 3 || audit.Msg.Entries[2].Action != "download" {
		t.Fatal("incomplete audit", err)
	}
	_, err = m.Audit(profile(3), logs)
	code(t, err, connect.CodePermissionDenied)
	_, err = m.Monitor(profile(4), logs)
	code(t, err, connect.CodePermissionDenied)
	mon, err := m.Monitor(profile(3), logs)
	if err != nil || len(mon.Msg.Events) != 3 || len(mon.Msg.Units) != 1 {
		t.Fatal("scope or duplicates", err)
	}
	for _, e := range mon.Msg.Events {
		if e.Id != "A" {
			t.Fatal("out of scope")
		}
	}
	if _, err = db.Exec("UPDATE mappings SET owner='00000000-0000-4000-8000-000000000002' WHERE person='person-a'"); err != nil {
		t.Fatal(err)
	}
	change := publish("A", 3, 5000000)
	accept(t, db, change, "conflict")
	if len(month(2).Documents) != 0 {
		t.Fatal("history reassigned")
	}
	change.Key = "withdraw"
	change.Kind = "revoke"
	change.PDF = nil
	change.Document.Slip = nil
	accept(t, db, change, "revoked")
	code(t, download(1, "A", 2), connect.CodeNotFound)
	if _, err = db.Exec("UPDATE mappings SET owner='00000000-0000-4000-8000-000000000001' WHERE person='person-a'"); err != nil {
		t.Fatal(err)
	}
	correction.Key = "repeat"
	accept(t, db, correction, "stale")
	d := month(1).Documents[0]
	if d.Slip != nil || d.HasPdf || d.Corrected {
		t.Fatal("withdrawal exposed data")
	}
	if err := download(1, "B", 1); err != nil {
		t.Fatal(err)
	}
	accept(t, db, verified(t, db, publish("A", 4, 4600000), "%PDF-v4"), "corrected")
	if _, err = db.Exec("ALTER TABLE audit ADD CONSTRAINT no_write CHECK(false) NOT VALID"); err != nil {
		t.Fatal(err)
	}
	code(t, download(1, "A", 4), connect.CodeUnavailable)
	_, err = m.Month(profile(1), connect.NewRequest(&pb.MonthRequest{Period: "2026-11"}))
	code(t, err, connect.CodeUnavailable)
}

func TestExchangeAndStatus(t *testing.T) {
	db := database(t)
	m := testModule(db)
	for _, tc := range []struct {
		person, result string
		approved       bool
	}{
		{"ambiguous", "ambiguous", true}, {"unknown", "unmatched", true}, {"person-a", "unapproved", false},
	} {
		e := publish(tc.person, 1, 1)
		e.Person = tc.person
		e.Approved = tc.approved
		accept(t, db, e, tc.result)
	}
	accept(t, db, publish("invalid", 1, 1e15), "invalid")
	res, err := m.Overview(profile(1), nil)
	if err != nil || len(res.Msg.Periods) != 0 {
		t.Fatal("blocked event was published", err)
	}
	for _, p := range []string{"2025-12", "2026-01"} {
		e := publish(p, 1, 0)
		e.Document.Period = p
		accept(t, db, e, "published")
	}
	status := Event{Kind: "delayed", Person: "person-a", Assignment: "main", Unit: "nursing", Key: "delay", Document: &pb.Document{Period: "2026-01", Version: 1}}
	accept(t, db, status, "delayed")
	month := connect.NewRequest(&pb.MonthRequest{Period: "2026-01"})
	r, err := m.Month(profile(1), month)
	if err != nil || len(r.Msg.Documents) != 1 || len(r.Msg.Statuses) != 1 {
		t.Fatal("lost data on delay", err)
	}
	recovery := status
	recovery.Key = "ok"
	recovery.Kind = "ok"
	recovery.Document = &pb.Document{Period: "2026-01", Version: 2}
	accept(t, db, recovery, "ok")
	status.Key = "old"
	accept(t, db, status, "stale")
	status.Key = "next"
	status.Kind = "pending"
	status.Document.Period = "2026-02"
	accept(t, db, status, "pending")
	res, err = m.Overview(profile(1), nil)
	if err != nil || res.Msg.Latest != "2026-01" || len(res.Msg.Periods) != 3 {
		t.Fatal("incorrect period", err)
	}
	r, err = m.Month(profile(1), month)
	if err != nil || len(r.Msg.Statuses) != 0 {
		t.Fatal("delay returned", err)
	}
	// A racing stream must converge on the highest approved version.
	var wg sync.WaitGroup
	for i := uint32(1); i <= 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := Apply(context.Background(), db, publish("race", i, int64(i))); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	var last int
	if err := db.QueryRow("SELECT version FROM current_documents WHERE doc='race'").Scan(&last); err != nil || last != 8 {
		t.Fatal("lost concurrent update", err)
	}
}

func TestHistoryPagingAndPermissions(t *testing.T) {
	db := database(t)
	m := testModule(db)
	ctx := profile(1)
	if _, err := m.Overview(context.Background(), nil); err == nil {
		t.Fatal("anonymous overview")
	}
	if _, err := m.Overview(profile(6), nil); err == nil {
		t.Fatal("unknown profile")
	}
	logs := connect.NewRequest(&pb.LogRequest{})
	_, err := m.Monitor(ctx, logs)
	code(t, err, connect.CodePermissionDenied)
	_, err = m.Audit(ctx, logs)
	code(t, err, connect.CodePermissionDenied)
	for i := 1; i <= pageSize+1; i++ {
		e := publish(fmt.Sprint(i), 1, 100)
		accept(t, db, e, "published")
	}
	other := publish("other", 1, 100)
	other.Unit = "it"
	other.Assignment = "second"
	accept(t, db, other, "published")
	if _, err = m.Month(ctx, connect.NewRequest(&pb.MonthRequest{Period: "2026-11"})); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("DELETE FROM grants WHERE permission='audit' AND unit='it'"); err != nil {
		t.Fatal(err)
	}
	events, err := m.Monitor(profile(3), logs)
	if err != nil || len(events.Msg.Events) != pageSize || events.Msg.Next == 0 {
		t.Fatal("monitor cursor", err)
	}
	events, err = m.Monitor(profile(3), connect.NewRequest(&pb.LogRequest{Before: events.Msg.Next}))
	if err != nil || len(events.Msg.Events) != 1 || events.Msg.Next != 0 || events.Msg.Events[0].Id != "1" {
		t.Fatal("monitor last page", err)
	}
	seen := map[string]bool{}
	for {
		rows, err := m.Audit(profile(4), logs)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range rows.Msg.Entries {
			if e.Id == "other" || seen[e.Id] {
				t.Fatal("wrong audit scope or repeated row")
			}
			seen[e.Id] = true
		}
		if rows.Msg.Next == 0 {
			break
		}
		logs.Msg.Before = rows.Msg.Next
	}
	if len(seen) != pageSize+1 {
		t.Fatal("audit pages incomplete")
	}
}

func TestPermissionChangesExcludeReads(t *testing.T) {
	m := testModule(database(t))
	check := func(r request, mode string) error {
		var locked bool
		err := r.tx.QueryRowContext(r.ctx, `SELECT EXISTS(
 SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
 AND classid=0 AND objid=$1 AND objsubid=1 AND mode=$2 AND granted)`, payrollAccessLock, mode).Scan(&locked)
		if err == nil && !locked {
			t.Errorf("missing %s on payroll access", mode)
		}
		return err
	}
	if _, err := serve(profile(3), m, func(r request, _ *pb.Empty) error {
		return check(r, "ShareLock")
	}); err != nil {
		t.Fatal(err)
	}
	for change, mode := range map[bool]string{false: "ShareLock", true: "ExclusiveLock"} {
		if _, err := servePayroll(profile(6), m, change, func(r request, _ bool, _ *pb.Empty) error {
			return check(r, mode)
		}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestLiveMDMIdentityRequired(t *testing.T) {
	db := database(t)
	m := testModule(db)
	empty := connect.NewRequest(&pb.Empty{})
	actor := profile(3)
	original := m.lookup
	for _, test := range []struct {
		name   string
		mutate func(*entity.User)
	}{
		{"inactive", func(u *entity.User) { u.Status = en.UserStatus_USER_STATUS_INACTIVE }},
		{"another profile", func(u *entity.User) { u.Uuid = "00000000-0000-4000-8000-000000000001" }},
		{"no staff role", func(u *entity.User) { u.Roles = []en.UserRole{en.UserRole_USER_ROLE_STUDENT} }},
	} {
		t.Run(test.name, func(t *testing.T) {
			m.lookup = func(ctx context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
				res, err := original(ctx, req)
				test.mutate(res.Msg.User)
				return res, err
			}
			_, err := m.Overview(actor, empty)
			code(t, err, connect.CodePermissionDenied)
			_, err = m.PayrollAccessFetch(actor, empty)
			code(t, err, connect.CodePermissionDenied)
		})
	}
	m.lookup = func(context.Context, *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
		return nil, connect.NewError(connect.CodeInternal, fmt.Errorf("private MDM failure"))
	}
	result, err := m.Overview(actor, empty)
	code(t, err, connect.CodeUnavailable)
	if result != nil || err.Error() != "unavailable: service unavailable" {
		t.Fatal("MDM failure exposed a result or internal error")
	}
	_, err = m.PayrollPermissionsFetch(profile(6), empty)
	code(t, err, connect.CodeUnavailable)
}

func TestReviewChecksCurrentAuthorRole(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec("INSERT INTO protected_access_reviewers VALUES ('00000000-0000-4000-8000-000000000002','analytics')"); err != nil {
		t.Fatal(err)
	}
	_, err := m.ProtectedAccessSave(profile(6), connect.NewRequest(&pb.ProtectedChange{
		Scope: "analytics", Reason: "test", ExpectedRevision: proto.Int64(0),
		Group: &pb.ProtectedGroup{Name: "Summary", Members: []string{"00000000-0000-4000-8000-000000000001"}, Rights: []*pb.ProtectedRight{{Permission: "university_summary"}}},
	}))
	if err != nil {
		t.Fatal(err)
	}
	var key string
	if err := db.QueryRow("SELECT id FROM protected_access_proposals").Scan(&key); err != nil {
		t.Fatal(err)
	}
	original := m.lookup
	m.lookup = func(ctx context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
		res, err := original(ctx, req)
		if req.Msg.Uuid == "00000000-0000-4000-8000-000000000006" {
			res.Msg.User.Roles = []en.UserRole{en.UserRole_USER_ROLE_STAFF}
		}
		return res, err
	}
	_, err = m.ProtectedAccessDecide(profile(2), connect.NewRequest(&pb.ProtectedDecision{Scope: "analytics", Id: key, Approve: true}))
	code(t, err, connect.CodePermissionDenied)
	_, err = m.PayrollPermissionsFetch(profile(6), connect.NewRequest(&pb.Empty{}))
	code(t, err, connect.CodePermissionDenied)
	var pending bool
	if err := db.QueryRow("SELECT approved IS NULL FROM protected_access_proposals WHERE id=$1", key).Scan(&pending); err != nil || !pending {
		t.Fatal("approval persisted after author lost admin role", err)
	}
}
