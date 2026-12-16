package salaria

import (
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

func TestProtectedApproval(t *testing.T) {
	db := database(t)
	m := testModule(db)
	id := func(n int) string { return fmt.Sprintf("00000000-0000-4000-8000-%012d", n) }
	if _, err := db.Exec("INSERT INTO protected_access_reviewers VALUES ($1,'analytics')", id(2)); err != nil {
		t.Fatal(err)
	}
	fetch := func(actor int) *pb.ProtectedAccess {
		res, err := m.ProtectedAccessFetch(profile(actor), connect.NewRequest(&pb.ProtectedScope{Scope: "analytics"}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	check := func(actor int, want int) {
		got, err := m.PayrollAccessFetch(profile(actor), connect.NewRequest(&pb.Empty{}))
		if err != nil || len(got.Msg.Grants) != want {
			t.Fatalf("profile %d grants expected %d: %v", actor, want, err)
		}
	}
	for _, actor := range []int{1, 5, 7} {
		_, err := m.ProtectedAccessFetch(profile(actor), connect.NewRequest(&pb.ProtectedScope{Scope: "analytics"}))
		code(t, err, connect.CodePermissionDenied)
	}
	_, err := m.ProtectedAccessFetch(profile(6), connect.NewRequest(&pb.ProtectedScope{Scope: "audit"}))
	code(t, err, connect.CodePermissionDenied)
	if !fetch(2).ReviewOnly || fetch(6).ReviewOnly {
		t.Fatal("incorrect manager scopes")
	}
	save := func(actor int, g *pb.ProtectedGroup, revision int64) error {
		_, err := m.ProtectedAccessSave(profile(actor), connect.NewRequest(&pb.ProtectedChange{
			Scope: "analytics", ExpectedRevision: &revision, Reason: "Проверка", Group: g,
		}))
		return err
	}
	decide := func(actor int, key string, approve bool) error {
		_, err := m.ProtectedAccessDecide(profile(actor), connect.NewRequest(&pb.ProtectedDecision{Scope: "analytics", Id: key, Approve: approve}))
		return err
	}
	group := &pb.ProtectedGroup{Name: "Руководители", Members: []string{id(6)}, Rights: []*pb.ProtectedRight{{Permission: "unit_summary", UnitId: "it"}}}
	code(t, save(6, group, 0), connect.CodePermissionDenied)
	group.Members = []string{id(2)}
	code(t, save(2, group, 0), connect.CodePermissionDenied)
	if err := save(6, group, 0); err != nil {
		t.Fatal(err)
	}
	key := fetch(2).Pending[0].Id
	code(t, decide(2, key, true), connect.CodePermissionDenied)
	if err := decide(2, key, false); err != nil {
		t.Fatal(err)
	}
	check(2, 0)
	group.Members = []string{id(1)}
	if err := save(6, group, 0); err != nil {
		t.Fatal(err)
	}
	check(1, 0)
	key = fetch(2).Pending[0].Id
	code(t, decide(6, key, true), connect.CodePermissionDenied)
	code(t, decide(5, key, true), connect.CodePermissionDenied)
	if _, err := db.Exec("DELETE FROM payroll_access_managers"); err != nil {
		t.Fatal(err)
	}
	code(t, decide(2, key, true), connect.CodePermissionDenied)
	if _, err := db.Exec("INSERT INTO payroll_access_managers VALUES ($1)", id(6)); err != nil {
		t.Fatal(err)
	}
	if err := decide(2, key, true); err != nil {
		t.Fatal(err)
	}
	code(t, decide(2, key, true), connect.CodeAborted)
	check(1, 1)
	current := fetch(6)
	if len(current.History) != 4 || current.Revision != 1 {
		t.Fatal("missing audit or invalid revision")
	}
	var saved *pb.ProtectedGroup
	for _, g := range current.Groups {
		if g.Name == group.Name {
			saved = g
		}
	}
	if saved == nil {
		t.Fatal("group missing")
	}
	next := proto.Clone(saved).(*pb.ProtectedGroup)
	next.Members = append(next.Members, id(3))
	if err := save(6, next, 1); err != nil {
		t.Fatal(err)
	}
	key = fetch(2).Pending[0].Id
	saved.Members = nil
	if err := save(6, saved, 1); err != nil {
		t.Fatal(err)
	}
	code(t, decide(2, key, true), connect.CodeAborted)
	check(1, 0)
	check(3, 0)
	group.ExpiresAt = time.Now().Add(-time.Hour).Format(time.RFC3339)
	code(t, save(6, group, 2), connect.CodeInvalidArgument)
	group.ExpiresAt = ""
	group.Rights[0].Permission = "audit"
	code(t, save(6, group, 2), connect.CodeInvalidArgument)
	check(8, 1)
	for _, g := range fetch(6).Groups {
		if g.Individual && g.Members[0] == id(8) {
			g.Members = nil
			if err := save(6, g, 2); err != nil {
				t.Fatal(err)
			}
		}
	}
	check(8, 0)
}

func TestProtectedAuditFailure(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec("ALTER TABLE protected_access_events ADD CHECK(false)"); err != nil {
		t.Fatal(err)
	}
	_, err := m.ProtectedAccessSave(profile(6), connect.NewRequest(&pb.ProtectedChange{
		Scope: "analytics", Reason: "Распоряжение", ExpectedRevision: proto.Int64(0),
		Group: &pb.ProtectedGroup{Name: "Аналитика", Members: []string{"00000000-0000-4000-8000-000000000001"}, Rights: []*pb.ProtectedRight{{Permission: "university_summary"}}},
	}))
	code(t, err, connect.CodeUnavailable)
	var n int
	if err := db.QueryRow("SELECT count(*) FROM protected_access_proposals").Scan(&n); err != nil || n != 0 {
		t.Fatal("proposal persisted without audit", err)
	}
}
