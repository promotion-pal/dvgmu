package salaria

import (
	"database/sql"
	"fmt"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

func seedHeadDetail(t *testing.T, db *sql.DB) {
	t.Helper()
	if _, err := db.Exec(`INSERT INTO payroll_analytics_grants(actor,permission,unit)
 VALUES ('00000000-0000-4000-8000-000000000008',3,'nursing')`); err != nil {
		t.Fatal(err)
	}
}

func TestPayrollPermissions(t *testing.T) {
	db := database(t)
	m := testModule(db)
	manager, head := profile(6), profile(8)
	headID := "00000000-0000-4000-8000-000000000008"
	managerID := "00000000-0000-4000-8000-000000000006"
	empty := connect.NewRequest(&pb.Empty{})
	noAdmin := auth.WithUser(manager, &auth.User{UUID: managerID, Roles: []string{auth.RoleStaff}})
	for _, ctx := range []int{1, 5, 7, 8} {
		_, err := m.PayrollPermissionsFetch(profile(ctx), empty)
		code(t, err, connect.CodePermissionDenied)
	}
	_, err := m.PayrollPermissionsFetch(noAdmin, empty)
	code(t, err, connect.CodePermissionDenied)
	list, err := m.PayrollPermissionsFetch(manager, empty)
	if err != nil || len(list.Msg.Profiles) != 8 || len(list.Msg.Units) != 2 {
		t.Fatalf("unexpected management directory: %v, %v", list, err)
	}
	for _, subject := range list.Msg.Profiles {
		if subject.ProfileId == managerID {
			t.Fatal("management directory includes the caller")
		}
	}
	access, err := m.PayrollAccessFetch(manager, empty)
	if err != nil || !access.Msg.CanManage || len(access.Msg.Grants) != 0 ||
		len(access.Msg.ManagementScopes) != 1 || access.Msg.ManagementScopes[0] != "analytics" {
		t.Fatalf("management must grant no financial access: %v, %v", access, err)
	}
	_, err = m.Audit(manager, connect.NewRequest(&pb.LogRequest{}))
	code(t, err, connect.CodePermissionDenied)

	summary := &pb.PayrollGrant{Permission: unitSummary, UnitId: "nursing"}
	detail := &pb.PayrollGrant{Permission: unitDetail, UnitId: "nursing"}
	input := &pb.PayrollPermissionsSetRequest{ProfileId: headID, ExpectedRevision: proto.Int64(0), Grants: []*pb.PayrollGrant{detail, summary}}
	for _, ctx := range []int{1, 5, 8} {
		_, err = m.PayrollPermissionsSet(profile(ctx), connect.NewRequest(input))
		code(t, err, connect.CodePermissionDenied)
	}
	_, err = m.PayrollPermissionsSet(noAdmin, connect.NewRequest(input))
	code(t, err, connect.CodePermissionDenied)
	_, err = m.PayrollPermissionsSet(manager, connect.NewRequest(&pb.PayrollPermissionsSetRequest{
		ProfileId: managerID, ExpectedRevision: proto.Int64(0),
	}))
	code(t, err, connect.CodePermissionDenied)
	_, err = m.PayrollPermissionsSet(manager, connect.NewRequest(&pb.PayrollPermissionsSetRequest{
		ProfileId: headID, ExpectedRevision: proto.Int64(0), Grants: []*pb.PayrollGrant{{Permission: unitDetail, UnitId: "missing"}},
	}))
	code(t, err, connect.CodeInvalidArgument)

	_, err = m.PayrollPermissionsSet(manager, connect.NewRequest(input))
	code(t, err, connect.CodePermissionDenied)
	_, err = m.PayrollPermissionsSet(manager, connect.NewRequest(&pb.PayrollPermissionsSetRequest{
		ProfileId: headID, ExpectedRevision: proto.Int64(0), Grants: []*pb.PayrollGrant{detail},
	}))
	code(t, err, connect.CodePermissionDenied)
	access, err = m.PayrollAccessFetch(head, empty)
	if err != nil || len(access.Msg.Grants) != 1 || !proto.Equal(access.Msg.Grants[0], summary) {
		t.Fatalf("legacy client expanded or replaced the original rights: %v, %v", access, err)
	}
	seedHeadDetail(t, db)
	if _, err := db.Exec(`INSERT INTO payroll_analytics_grants(actor,permission,unit) VALUES ($1,2,'it')`, headID); err != nil {
		t.Fatal(err)
	}
	reduced, err := m.PayrollPermissionsSet(manager, connect.NewRequest(input))
	if err != nil || len(reduced.Msg.Grants) != 2 || reduced.Msg.Revision == 0 {
		t.Fatalf("revoke second unit: %v, %v", reduced, err)
	}
	access, err = m.PayrollAccessFetch(head, empty)
	if err != nil || len(access.Msg.Grants) != 2 || len(access.Msg.Units) != 1 {
		t.Fatalf("recheck grant in same session: %v, %v", access, err)
	}
	retain := &pb.PayrollPermissionsSetRequest{ProfileId: headID, ExpectedRevision: &reduced.Msg.Revision, Grants: []*pb.PayrollGrant{summary}}
	revoked, err := m.PayrollPermissionsSet(manager, connect.NewRequest(retain))
	if err != nil || len(revoked.Msg.Grants) != 1 || revoked.Msg.Revision <= reduced.Msg.Revision {
		t.Fatalf("revoke detail: %v, %v", revoked, err)
	}
	_, err = m.PayrollPermissionsSet(manager, connect.NewRequest(input))
	code(t, err, connect.CodeAborted)
	access, err = m.PayrollAccessFetch(head, empty)
	if err != nil || len(access.Msg.Grants) != 1 || !proto.Equal(access.Msg.Grants[0], summary) {
		t.Fatalf("revoked right must disappear while summary remains: %v, %v", access, err)
	}
	if _, err := m.PayrollSummaryFetch(head, connect.NewRequest(&pb.PayrollSummaryRequest{Period: "2026-11", UnitId: "nursing"})); err != nil {
		t.Fatal("summary was lost:", err)
	}
	var changes int
	if err := db.QueryRow(`SELECT count(*) FROM payroll_access_changes
 WHERE actor=$1 AND subject=$2 AND jsonb_array_length(before_grants)<>jsonb_array_length(after_grants)`, managerID, headID).Scan(&changes); err != nil || changes != 2 {
		t.Fatalf("unexpected access log: %d, %v", changes, err)
	}
	if _, err := db.Exec("ALTER TABLE payroll_access_changes ADD CONSTRAINT block_revoke CHECK (jsonb_array_length(after_grants) > 0) NOT VALID"); err != nil {
		t.Fatal(err)
	}
	input.ExpectedRevision = &revoked.Msg.Revision
	input.Grants = nil
	_, err = m.PayrollPermissionsSet(manager, connect.NewRequest(input))
	code(t, err, connect.CodeUnavailable)
	access, err = m.PayrollAccessFetch(head, empty)
	if err != nil || len(access.Msg.Grants) != 1 || !proto.Equal(access.Msg.Grants[0], summary) {
		t.Fatalf("failed log did not roll back the permission change: %v, %v", access, err)
	}
	if err := db.QueryRow("SELECT count(*) FROM protected_access_events WHERE scope='analytics' AND action='revoked' AND actor=$1 AND reason<>''", managerID).Scan(&changes); err != nil || changes != 2 {
		t.Fatalf("legacy revocations missing from protected journal: %d, %v", changes, err)
	}
	var revision int64
	if err := db.QueryRow("SELECT revision FROM protected_access_scopes WHERE scope='analytics'").Scan(&revision); err != nil || revision != 2 {
		t.Fatalf("only committed legacy changes must invalidate pending proposals: %d, %v", revision, err)
	}
}

func TestPayrollSummary(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec(`INSERT INTO expected_payroll_periods VALUES
 ('nursing','2026-07'),('it','2026-07'),('nursing','2026-11'),('it','2026-11'),('nursing','2026-12');
 INSERT INTO expected_payroll_documents (doc,unit,period,person,assignment) VALUES
 ('A','nursing','2026-11','person-a','main'),('B','it','2026-11','person-a','second'),
 ('C','it','2026-11','person-b','main'),('D','nursing','2026-12','person-a','main')`); err != nil {
		t.Fatal(err)
	}
	a, b := publish("A", 1, 6000000), publish("B", 1, 2115055)
	a.Document.Slip.Due = proto.Int64(3220000)
	b.Assignment, b.Unit = "second", "it"
	accept(t, db, a, "published")
	accept(t, db, b, "published")

	fetch := func(actor int, period, unit string) *pb.PayrollSummaryResponse {
		t.Helper()
		result, err := m.PayrollSummaryFetch(profile(actor), connect.NewRequest(&pb.PayrollSummaryRequest{Period: period, UnitId: unit}))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg
	}
	for _, match := range []struct {
		actor int
		unit  string
	}{{1, "nursing"}, {5, ""}, {6, ""}, {9, "nursing"}, {8, "it"}, {8, ""}, {7, "nursing"}, {8, "unknown"}} {
		t.Run(fmt.Sprintf("denied_%d_%s", match.actor, match.unit), func(t *testing.T) {
			_, err := m.PayrollSummaryFetch(profile(match.actor), connect.NewRequest(&pb.PayrollSummaryRequest{Period: "2026-11", UnitId: match.unit}))
			code(t, err, connect.CodePermissionDenied)
		})
	}
	_, err := m.PayrollSummaryFetch(profile(8), connect.NewRequest(&pb.PayrollSummaryRequest{Period: "2026-00", UnitId: "nursing"}))
	code(t, err, connect.CodeInvalidArgument)

	unit := fetch(8, "2026-11", "nursing")
	if unit.Unit.GetId() != "nursing" || unit.Unit.GetName() == "" || unit.Coverage != pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE ||
		unit.GetAdd() != 6000000 || unit.Take == nil || unit.GetTake() != 0 || unit.GetDue() != 3220000 ||
		unit.GetEmployees() != 1 || unit.GetAverageAdd() != 6000000 || unit.UpdatedAt == "" {
		t.Fatalf("incorrect department summary: %v", unit)
	}
	university := fetch(7, "2026-11", "")
	if university.Unit != nil || university.Coverage != pb.PayrollCoverage_PAYROLL_COVERAGE_PARTIAL ||
		university.GetAdd() != 8115055 || university.GetDue() != 3220000 || university.GetEmployees() != 1 || university.AverageAdd != nil {
		t.Fatalf("incorrect partial university summary: %v", university)
	}
	if july := fetch(7, "2026-07", ""); july.Coverage != pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE ||
		july.Add == nil || july.GetAdd() != 0 || july.Employees == nil || july.GetEmployees() != 0 || july.AverageAdd != nil {
		t.Fatalf("incorrect confirmed empty month: %v", july)
	}
	if june := fetch(7, "2026-06", ""); june.Coverage != pb.PayrollCoverage_PAYROLL_COVERAGE_NO_DATA || june.Add != nil || june.Employees != nil {
		t.Fatalf("incorrect unconfirmed month: %v", june)
	}
	if dec := fetch(8, "2026-12", "nursing"); dec.Coverage != pb.PayrollCoverage_PAYROLL_COVERAGE_WAITING || dec.Add != nil || dec.Employees != nil {
		t.Fatalf("incorrect waiting month: %v", dec)
	}
	series, err := m.PayrollAnalyticsFetch(profile(8), connect.NewRequest(&pb.PayrollAnalyticsRequest{Period: "2026-11", UnitId: "nursing", EndMonth: 12}))
	if err != nil || len(series.Msg.Series) != 12 {
		t.Fatal("missing monthly series", err)
	}
	for _, month := range []int{6, 7, 11, 12} {
		want := fetch(8, fmt.Sprintf("2026-%02d", month), "nursing")
		if !proto.Equal(series.Msg.Series[month-1], want) {
			t.Fatalf("monthly coverage differs from standalone summary for month %d", month)
		}
	}

	corrected := publish("A", 2, 4500000)
	corrected.Document.Slip.Due = proto.Int64(2000000)
	accept(t, db, corrected, "corrected")
	a.Key = "replay-old"
	accept(t, db, a, "stale")
	if unit := fetch(8, "2026-11", "nursing"); unit.GetAdd() != 4500000 {
		t.Fatalf("stale event changed the total: %v", unit)
	}
	revoked := publish("A", 3, 0)
	revoked.Kind = "revoke"
	revoked.Document.Slip = nil
	accept(t, db, revoked, "revoked")
	if unit := fetch(8, "2026-11", "nursing"); unit.Add != nil || unit.Employees != nil || unit.UpdatedAt == "" {
		t.Fatalf("revoked payroll leaked into summary: %v", unit)
	}
}

func TestPayrollExampleScopesAndAudit(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec(`INSERT INTO payroll_example_months
 SELECT 'regular', '2026-'||lpad(i::text,2,'0'), false FROM generate_series(1,11) i;
 INSERT INTO payroll_example_documents VALUES
 ('regular','2026-11','nursing','A','person-a','{"id":"A","ver":1,"person":"person-a","name":"Example A","job":"Assistant","add":6000000,"take":780000,"due":3220000,"items":[{"label":"Salary","amount":6000000}]}'),
 ('regular','2026-11','it','B','person-a','{"id":"B","ver":1,"person":"person-a","name":"Example A","job":"Engineer","add":2115055,"take":275000,"due":1032055}');`); err != nil {
		t.Fatal(err)
	}
	scope := &pb.PayrollExampleRequest{Period: "2026-11", Scenario: "regular"}
	result, err := m.PayrollExampleFetch(profile(7), connect.NewRequest(scope))
	if err != nil || len(result.Msg.Series) != 11 || result.Msg.Series[10].GetAdd() != 8115055 ||
		result.Msg.Series[10].GetEmployees() != 1 || len(result.Msg.Documents) != 0 || len(result.Msg.Comparison) != 0 {
		t.Fatalf("university summary returned wrong data: %v, %v", result, err)
	}
	scope.UnitId, scope.Roster = "nursing", true
	_, err = m.PayrollExampleFetch(profile(8), connect.NewRequest(scope))
	code(t, err, connect.CodePermissionDenied)
	headID := "00000000-0000-4000-8000-000000000008"
	seedHeadDetail(t, db)
	result, err = m.PayrollExampleFetch(profile(8), connect.NewRequest(scope))
	if err != nil || len(result.Msg.Documents) != 1 || len(result.Msg.Documents[0].Items) != 0 {
		t.Fatalf("roster returned wrong data: %v, %v", result, err)
	}
	scope.Person, scope.Roster = "person-a", false
	result, err = m.PayrollExampleFetch(profile(8), connect.NewRequest(scope))
	if err != nil || len(result.Msg.Documents) != 1 || len(result.Msg.Documents[0].Items) != 1 ||
		result.Msg.Documents[0].GetAdd() != 6000000 {
		t.Fatalf("card returned wrong scope or amounts: %v, %v", result, err)
	}
	scope.UnitId = "it"
	_, err = m.PayrollExampleFetch(profile(8), connect.NewRequest(scope))
	code(t, err, connect.CodePermissionDenied)
	log, err := m.Audit(profile(4), connect.NewRequest(&pb.LogRequest{}))
	if err != nil || len(log.Msg.Entries) != 2 || log.Msg.Entries[0].Action != "payroll_person" ||
		log.Msg.Entries[1].Action != "payroll_roster" || log.Msg.Entries[0].Owner != "Example A" {
		t.Fatalf("unexpected analytics audit: %v, %v", log, err)
	}
	if _, err := db.Exec("DELETE FROM payroll_analytics_grants WHERE actor=$1 AND permission=3", headID); err != nil {
		t.Fatal(err)
	}
	scope.UnitId = "nursing"
	_, err = m.PayrollExampleFetch(profile(8), connect.NewRequest(scope))
	code(t, err, connect.CodePermissionDenied)
}

func TestPayrollAnalyticsReportsRecordedSettlements(t *testing.T) {
	db := database(t)
	m := testModule(db)
	seedHeadDetail(t, db)
	tests := []struct {
		id                 string
		paid, due, balance *int64
		want               bool
	}{
		{"settled", proto.Int64(10000), proto.Int64(0), nil, true},
		{"advance", proto.Int64(4000), proto.Int64(6000), nil, false},
		{"unknown-balance", proto.Int64(4000), nil, nil, false},
		{"unknown-payment", nil, proto.Int64(0), nil, false},
		{"zero-payment", proto.Int64(0), proto.Int64(0), nil, false},
		{"outstanding-balance", proto.Int64(4000), proto.Int64(0), proto.Int64(6000), false},
	}
	for _, tc := range tests {
		event := publish(tc.id, 1, 10000)
		event.Document.Slip.Paid = tc.paid
		event.Document.Slip.Due = tc.due
		event.Document.Slip.BalanceDue = tc.balance
		accept(t, db, event, "published")
	}
	for _, person := range []string{"", "person-a"} {
		result, err := m.PayrollAnalyticsFetch(profile(8), connect.NewRequest(&pb.PayrollAnalyticsRequest{
			Period: "2026-11", UnitId: "nursing", Roster: person == "", Person: person,
		}))
		if err != nil || len(result.Msg.Documents) != len(tests) {
			t.Fatalf("unexpected analytics response: %v, %v", result, err)
		}
		byID := make(map[string]*pb.PayrollAnalyticsDocument)
		for _, doc := range result.Msg.Documents {
			byID[doc.Id] = doc
		}
		for _, tc := range tests {
			if doc := byID[tc.id]; doc == nil || doc.PaidInFull != tc.want {
				t.Errorf("paid in full for %s: got %v, want %v", tc.id, doc.GetPaidInFull(), tc.want)
			}
		}
	}
}

func TestPayrollAnalyticsUsesCurrentDocumentsAndAuditsDetail(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec(`INSERT INTO expected_payroll_periods VALUES
 ('nursing','2026-07'),('it','2026-07'),('nursing','2026-11'),('it','2026-11');
 INSERT INTO expected_payroll_documents (doc,unit,period,person,assignment) VALUES
 ('A','nursing','2026-11','person-a','main'),('B','it','2026-11','person-a','second'),
 ('C','it','2026-11','person-b','main');`); err != nil {
		t.Fatal(err)
	}
	a, b := publish("A", 1, 6000000), publish("B", 1, 2115055)
	a.Document.Slip.Employee = "Specific employee"
	a.Document.Slip.Due = proto.Int64(3220000)
	a.Document.Slip.Earnings = []*pb.Row{{Id: "salary", Label: "Salary", Note: "Explanation", Amount: proto.Int64(6000000)}}
	b.Unit, b.Assignment = "it", "second"
	accept(t, db, a, "published")
	accept(t, db, b, "published")
	fetch := func(actor int, request *pb.PayrollAnalyticsRequest) (*connect.Response[pb.PayrollAnalyticsResponse], error) {
		return m.PayrollAnalyticsFetch(profile(actor), connect.NewRequest(request))
	}
	unit := &pb.PayrollAnalyticsRequest{Period: "2026-11", UnitId: "nursing", EndMonth: 12}
	result, err := fetch(8, unit)
	if err != nil || len(result.Msg.Series) != 12 || len(result.Msg.Documents) != 0 || result.Msg.CanDetail ||
		len(result.Msg.Comparison) != 0 || result.Msg.Series[10].GetAdd() != 6000000 {
		t.Fatalf("expected own aggregate with no personal details: %v, %v", result, err)
	}
	for _, forbidden := range []string{"", "it", "missing"} {
		_, err := fetch(8, &pb.PayrollAnalyticsRequest{Period: unit.Period, UnitId: forbidden})
		code(t, err, connect.CodePermissionDenied)
	}
	_, err = fetch(9, unit)
	code(t, err, connect.CodePermissionDenied)
	university := &pb.PayrollAnalyticsRequest{Period: unit.Period}
	result, err = fetch(7, university)
	if err != nil || len(result.Msg.Documents) != 0 || len(result.Msg.Comparison) != 0 {
		t.Fatalf("university response included ungranted scopes or documents: %v, %v", result, err)
	}
	partial := result.Msg.Series[10]
	if partial.GetAdd() != 8115055 || !partial.PartialAdd || partial.GetEmployees() != 1 || partial.AverageAdd != nil ||
		partial.Coverage != pb.PayrollCoverage_PAYROLL_COVERAGE_PARTIAL || result.Msg.Series[5].Add != nil ||
		result.Msg.Series[6].Add == nil || result.Msg.Series[6].GetAdd() != 0 {
		t.Fatalf("unexpected coverage or known amounts: %v", result.Msg.Series)
	}
	unit.Roster = true
	_, err = fetch(8, unit)
	code(t, err, connect.CodePermissionDenied)
	headID := "00000000-0000-4000-8000-000000000008"
	summary := &pb.PayrollGrant{Permission: unitSummary, UnitId: unit.UnitId}
	seedHeadDetail(t, db)
	result, err = fetch(8, unit)
	if err != nil || len(result.Msg.Documents) != 1 || result.Msg.Documents[0].Name != a.Document.Slip.Employee || len(result.Msg.Documents[0].Items) != 0 {
		t.Fatalf("roster returned wrong personal data: %v, %v", result, err)
	}
	unit.Roster, unit.Person = false, "person-a"
	result, err = fetch(8, unit)
	if err != nil || len(result.Msg.Documents) != 1 || result.Msg.Documents[0].Id != "A" ||
		len(result.Msg.Documents[0].Items) != 1 || result.Msg.Documents[0].Items[0].Note != "Explanation" {
		t.Fatalf("card returned wrong scope or breakdown: %v, %v", result, err)
	}
	_, err = m.Download(profile(8), connect.NewRequest(&pb.DownloadRequest{Period: unit.Period, Id: "A", Version: 1}))
	code(t, err, connect.CodeNotFound)
	log, err := m.Audit(profile(4), connect.NewRequest(&pb.LogRequest{}))
	if err != nil || len(log.Msg.Entries) != 2 || log.Msg.Entries[0].Action != "payroll_person" ||
		log.Msg.Entries[0].Id != "A" || log.Msg.Entries[0].Version != 1 || log.Msg.Entries[1].Action != "payroll_roster" {
		t.Fatalf("missing actual revision audit: %v, %v", log, err)
	}

	if _, err := db.Exec(`ALTER TABLE audit ADD CONSTRAINT block_card CHECK (action<>'payroll_person') NOT VALID`); err != nil {
		t.Fatal(err)
	}
	result, err = fetch(8, unit)
	code(t, err, connect.CodeUnavailable)
	if result != nil {
		t.Fatal("an unaudited read returned a response")
	}
	if _, err := db.Exec(`ALTER TABLE audit DROP CONSTRAINT block_card`); err != nil {
		t.Fatal(err)
	}

	change := publish("A", 2, 6500000)
	change.Document.Slip.Due = proto.Int64(3500000)
	accept(t, db, change, "corrected")
	status := publish("", 1, 0)
	status.Kind = "delayed"
	status.Document.Slip = nil
	accept(t, db, status, "delayed")
	a.Key = "replay-old-a"
	accept(t, db, a, "stale")
	result, err = fetch(8, unit)
	if err != nil || len(result.Msg.Documents) != 1 || result.Msg.Documents[0].Version != 2 ||
		!result.Msg.Documents[0].Corrected || result.Msg.Series[10].GetAdd() != 6500000 || !result.Msg.Series[10].HasDelay {
		t.Fatalf("analytics did not reflect the latest approved version and delay: %v, %v", result, err)
	}
	withdrawal := publish("A", 3, 0)
	withdrawal.Kind, withdrawal.Document.Slip = "revoke", nil
	accept(t, db, withdrawal, "revoked")
	_, err = fetch(8, unit)
	code(t, err, connect.CodeNotFound)
	c := publish("C", 1, 5500000)
	c.Unit, c.Person = "it", "person-b"
	b.Document.Slip.Due, c.Document.Slip.Due = proto.Int64(1000000), proto.Int64(2500000)
	b.Document.Version, b.Key = 2, "B-complete"
	accept(t, db, b, "corrected")
	accept(t, db, c, "published")
	result, err = fetch(7, university)
	if err != nil || result.Msg.Series[10].GetAdd() != 7615055 || result.Msg.Series[10].GetEmployees() != 2 || !result.Msg.Series[10].HasRevoked {
		t.Fatalf("withdrawal affected another appointment or receipt: %v, %v", result, err)
	}
	_, err = m.PayrollPermissionsSet(profile(6), connect.NewRequest(&pb.PayrollPermissionsSetRequest{
		ProfileId: headID, ExpectedRevision: proto.Int64(0), Grants: []*pb.PayrollGrant{summary},
	}))
	if err != nil {
		t.Fatal(err)
	}
	_, err = fetch(8, unit)
	code(t, err, connect.CodePermissionDenied)
}

func TestPayrollAnalyticsAnnualSummary(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec(`INSERT INTO expected_payroll_periods VALUES
 ('nursing','2026-01'),('it','2026-01'),('nursing','2026-11'),('it','2026-11');
 INSERT INTO payroll_assignment_categories VALUES
 ('nursing','2026-01','person-a','main','00000000-0000-4000-8000-000000000001','pps'),
 ('it','2026-11','person-a','second','00000000-0000-4000-8000-000000000001','research');`); err != nil {
		t.Fatal(err)
	}
	artifact := publish("january", 1, 100000)
	artifact.Document.Period = "2026-01"
	accept(t, db, artifact, "published")
	corrected := publish("january", 2, 120000)
	corrected.Document.Period = "2026-01"
	corrected.Document.Slip.Due = proto.Int64(30000)
	accept(t, db, corrected, "corrected")
	secondJob := publish("november", 1, 200000)
	secondJob.Unit, secondJob.Assignment = "it", "second"
	secondJob.Document.Slip.Due = proto.Int64(40000)
	accept(t, db, secondJob, "published")
	withoutAccrual := publish("march", 1, 0)
	withoutAccrual.Document.Period = "2026-03"
	withoutAccrual.Person, withoutAccrual.Unit = "person-b", "it"
	withoutAccrual.Document.Slip.Add = nil
	withoutAccrual.Document.Slip.Due = proto.Int64(60000)
	accept(t, db, withoutAccrual, "published")
	otherYear := publish("previous-year", 1, 500000)
	otherYear.Document.Period = "2025-12"
	accept(t, db, otherYear, "published")
	if _, err := db.Exec(`INSERT INTO payroll_analytics_grants VALUES
 ('00000000-0000-4000-8000-000000000007',2,'nursing')`); err != nil {
		t.Fatal(err)
	}

	fetch := func(actor int, unit string) (*connect.Response[pb.PayrollAnalyticsResponse], error) {
		return m.PayrollAnalyticsFetch(profile(actor), connect.NewRequest(&pb.PayrollAnalyticsRequest{
			Period: "2026-01", UnitId: unit, Annual: true,
		}))
	}
	result, err := fetch(7, "")
	if err != nil {
		t.Fatal(err)
	}
	categories := make(map[string]*pb.PayrollSummaryResponse)
	for _, row := range result.Msg.Categories {
		categories[row.Code] = row.Summary
	}
	npr := categories["npr"]
	if npr.GetEmployees() != 1 || npr.GetAverageAdd() != 320000 || npr.GetDue() != 70000 ||
		categories["pps"].GetAdd() != 120000 || categories["research"].GetAdd() != 200000 ||
		categories["aup"].GetEmployees() != 0 || categories["unclassified"] != nil {
		t.Fatalf("incorrect annual categories: %v", categories)
	}
	march, err := m.PayrollAnalyticsFetch(profile(7), connect.NewRequest(&pb.PayrollAnalyticsRequest{Period: "2026-03"}))
	if err != nil {
		t.Fatal(err)
	}
	var unclassified *pb.PayrollSummaryResponse
	for _, row := range march.Msg.Categories {
		if row.Code == "unclassified" {
			unclassified = row.Summary
		}
	}
	if unclassified == nil || unclassified.Add != nil || unclassified.GetDue() != 60000 {
		t.Fatalf("lost unclassified document with missing accrual: %v", march.Msg.Categories)
	}
	year := result.Msg.AnnualSummary
	if year == nil || year.Period != "2026" || year.GetAdd() != 320000 || year.GetDue() != 70000 || year.GetEmployees() != 1 ||
		year.PartialAdd || year.GetAverageAdd() != 320000 || !year.HasCorrections || len(result.Msg.Series) != 12 ||
		result.Msg.Series[2].Add != nil || len(result.Msg.Documents) != 0 {
		t.Fatalf("unexpected annual summary: %v", result.Msg)
	}
	if len(result.Msg.Comparison) != 1 || result.Msg.Comparison[0].Unit.Id != "nursing" || result.Msg.Comparison[0].GetAdd() != 120000 {
		t.Fatalf("comparison should contain only the authorized unit's annual total: %v", result.Msg.Comparison)
	}
	unit, err := fetch(8, "nursing")
	if err != nil || len(unit.Msg.Categories) != 0 || unit.Msg.AnnualSummary.GetAdd() != 120000 || len(unit.Msg.Documents) != 0 {
		t.Fatalf("unexpected department summary: %v, %v", unit, err)
	}
	_, err = fetch(8, "")
	code(t, err, connect.CodePermissionDenied)
	_, err = m.PayrollAnalyticsFetch(profile(8), connect.NewRequest(&pb.PayrollAnalyticsRequest{
		Period: "2026-01", UnitId: "nursing", Annual: true, Roster: true,
	}))
	code(t, err, connect.CodePermissionDenied)
	if _, err := db.Exec(`INSERT INTO payroll_analytics_grants VALUES ('00000000-0000-4000-8000-000000000008',3,'nursing')`); err != nil {
		t.Fatal(err)
	}
	for _, person := range []string{"", "person-a"} {
		result, err := m.PayrollAnalyticsFetch(profile(8), connect.NewRequest(&pb.PayrollAnalyticsRequest{
			Period: "2026-11", UnitId: "nursing", Annual: true, Roster: person == "", Person: person,
		}))
		if err != nil || len(result.Msg.Documents) != 1 || result.Msg.Documents[0].Period != "2026-01" || result.Msg.Documents[0].GetAdd() != 120000 {
			t.Fatalf("unexpected annual employee detail: %v %v", result, err)
		}
	}
}

func TestPayrollSectorAssignments(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec(`INSERT INTO payroll_analytics_grants VALUES
 ('00000000-0000-4000-8000-000000000007',2,'it');
 INSERT INTO staffing_sectors VALUES
 ('it','2026-10','alpha','Первый'),('it','2026-11','alpha','Первый'),('it','2026-11','beta','Второй');
 INSERT INTO staffing_assignments VALUES
 ('it','2026-10','alpha','test-a','person-a','second','00000000-0000-4000-8000-000000000001'),
 ('it','2026-11','beta','test-a','person-a','second','00000000-0000-4000-8000-000000000001'),
 ('it','2026-11','alpha','test-c',NULL,NULL,NULL)`); err != nil {
		t.Fatal(err)
	}
	for _, event := range []struct {
		id, period, person, assignment string
		amount                         int64
	}{
		{"oct", "2026-10", "person-a", "second", 100},
		{"nov", "2026-11", "person-a", "second", 200},
		{"nov-extra", "2026-11", "person-a", "second", 50},
		{"unlinked", "2026-11", "person-b", "main", 400},
	} {
		item := publish(event.id, 1, event.amount)
		item.Unit, item.Person, item.Assignment, item.Document.Period = "it", event.person, event.assignment, event.period
		accept(t, db, item, "published")
	}
	correction := publish("nov", 2, 300)
	correction.Unit, correction.Assignment = "it", "second"
	accept(t, db, correction, "corrected")
	fetch := func(actor int, annual bool) map[string]*pb.PayrollSectorSummary {
		t.Helper()
		res, err := m.PayrollAnalyticsFetch(profile(actor), connect.NewRequest(&pb.PayrollAnalyticsRequest{
			UnitId: "it", Period: "2026-11", Annual: annual,
		}))
		if err != nil {
			t.Fatal(err)
		}
		if len(res.Msg.Documents) != 0 {
			t.Fatal("sector breakdown returned personal documents")
		}
		rows := make(map[string]*pb.PayrollSectorSummary)
		for _, row := range res.Msg.Sectors {
			rows[row.SectorId] = row
		}
		return rows
	}
	month := fetch(7, false)
	if len(month) != 3 || month["alpha"].GetAssignments() != 1 || month["alpha"].Add != nil ||
		month["beta"].GetAssignments() != 1 || month["beta"].Employees != 1 || month["beta"].GetAdd() != 350 ||
		month[""].GetAdd() != 400 || month[""].Assignments != nil {
		t.Fatal("monthly roster or unlinked payroll mismatch", month)
	}
	year := fetch(7, true)
	if year["alpha"].GetAdd() != 100 || year["beta"].GetAdd() != 350 || year[""].GetAdd() != 400 ||
		year["beta"].Assignments != nil {
		t.Fatal("annual totals must use each month's roster", year)
	}
	if len(fetch(9, false)) != 0 {
		t.Fatal("sector details returned without university summary access")
	}
}

func TestProtectedGroupsEffectiveRights(t *testing.T) {
	db := database(t)
	m := testModule(db)
	actor := profile(8)
	const actorID = "00000000-0000-4000-8000-000000000008"
	if _, err := db.Exec(`WITH groups AS (
 INSERT INTO protected_access_groups(scope,name,reason)
 SELECT scope,scope,'test' FROM protected_access_scopes RETURNING id,scope
), members AS (
 INSERT INTO protected_access_members SELECT id,$1 FROM groups
)
 INSERT INTO protected_access_rights
 SELECT id,scope,'nursing' FROM groups WHERE scope<>'analytics'
 UNION ALL SELECT id,'unit_summary','nursing' FROM groups WHERE scope='analytics'
 UNION ALL SELECT id,'unit_detail','nursing' FROM groups WHERE scope='analytics'`, actorID); err != nil {
		t.Fatal(err)
	}
	accept(t, db, publish("A", 1, 1200), "published")
	other := publish("B", 1, 1500)
	other.Assignment, other.Unit = "second", "it"
	accept(t, db, other, "published")
	for i, doc := range []string{"A", "B"} {
		if _, err := m.PayslipQuestionCreate(profile(1), connect.NewRequest(&pb.PayslipQuestionCreateRequest{
			Period: "2026-11", DocumentId: doc, Version: 1, Text: "test",
			RequestKey: fmt.Sprintf("00000000-0000-4000-9000-%012d", i),
		})); err != nil {
			t.Fatal(err)
		}
	}
	empty := connect.NewRequest(&pb.Empty{})
	logs := connect.NewRequest(&pb.LogRequest{})
	overview, err := m.Overview(actor, empty)
	if err != nil || !overview.Msg.CanAudit || !overview.Msg.CanMonitor || !overview.Msg.CanAnswerQuestions {
		t.Fatalf("group capabilities unavailable: %v", err)
	}
	monitor, err := m.Monitor(actor, logs)
	if err != nil || len(monitor.Msg.Events) != 1 || monitor.Msg.Events[0].Id != "A" {
		t.Fatalf("wrong monitor scope: %v", err)
	}
	audit, err := m.Audit(actor, logs)
	if err != nil || len(audit.Msg.Entries) != 1 || audit.Msg.Entries[0].Id != "A" {
		t.Fatalf("wrong audit scope: %v", err)
	}
	queue, err := m.PayslipQuestionQueueFetch(actor, logs)
	if err != nil || len(queue.Msg.Entries) != 1 || queue.Msg.Entries[0].DocumentId != "A" {
		t.Fatalf("wrong accounting scope: %v", err)
	}
	reply := connect.NewRequest(&pb.PayslipQuestionReplyRequest{Id: queue.Msg.Entries[0].Id, Text: "reply"})
	if _, err := m.PayslipQuestionReply(actor, reply); err != nil {
		t.Fatal(err)
	}

	access, err := m.PayrollAccessFetch(actor, empty)
	if err != nil || access.Msg.CanManage || len(access.Msg.ManagementScopes) != 0 || len(access.Msg.Grants) != 2 || len(access.Msg.Units) != 1 {
		t.Fatalf("group and direct grants not combined correctly: %v", err)
	}
	roster := connect.NewRequest(&pb.PayrollAnalyticsRequest{Period: "2026-11", UnitId: "nursing", Roster: true})
	people, err := m.PayrollAnalyticsFetch(actor, roster)
	if err != nil || len(people.Msg.Documents) != 1 || people.Msg.Documents[0].Id != "A" {
		t.Fatalf("wrong roster scope: %v", err)
	}
	_, err = m.Month(actor, connect.NewRequest(&pb.MonthRequest{Period: "2026-11", Id: "A"}))
	code(t, err, connect.CodeNotFound)
	_, err = m.PayrollPermissionsSet(profile(6), connect.NewRequest(&pb.PayrollPermissionsSetRequest{
		ProfileId: actorID, ExpectedRevision: proto.Int64(0), Grants: access.Msg.Grants,
	}))
	code(t, err, connect.CodePermissionDenied)

	if _, err := db.Exec("UPDATE protected_access_groups SET expires_at=statement_timestamp()-interval '1 second'"); err != nil {
		t.Fatal(err)
	}
	_, err = m.PayrollAnalyticsFetch(actor, roster)
	code(t, err, connect.CodePermissionDenied)
	_, err = m.Monitor(actor, logs)
	code(t, err, connect.CodePermissionDenied)
	_, err = m.Audit(actor, logs)
	code(t, err, connect.CodePermissionDenied)
	_, err = m.PayslipQuestionQueueFetch(actor, logs)
	code(t, err, connect.CodePermissionDenied)
	_, err = m.PayslipQuestionReply(actor, reply)
	code(t, err, connect.CodePermissionDenied)
	access, err = m.PayrollAccessFetch(actor, empty)
	if err != nil || len(access.Msg.Grants) != 1 || access.Msg.Grants[0].Permission != unitSummary {
		t.Fatalf("expiration affected the direct grant: %v", err)
	}
}
