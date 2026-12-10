package salaria

import (
	"database/sql"
	"os"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

// Only the test schema owner can add references. In the local deployment,
// they come from a separate, previously checked fixture manifest.
func verified(t *testing.T, db *sql.DB, e Event, file string) Event {
	t.Helper()
	e.Document.Received = "2026-12-02"
	e.PDF = []byte(file)
	d := proto.Clone(e.Document).(*pb.Document)
	d.HasPdf = true
	d.Corrected = d.Version > 1
	wire, err := proto.MarshalOptions{Deterministic: true}.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO verified_pdfs VALUES($1,$2,$3,'00000000-0000-4000-8000-000000000001',$4,$5,$6,sha256($7),sha256($8))`, d.Id, d.Version, d.Period, e.Person, e.Assignment, e.Unit, wire, e.PDF)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestPDFBoundToCurrentSnapshot(t *testing.T) {
	db := database(t)
	m := &Module{db}
	a := verified(t, db, publish("A", 1, 3220000), "%PDF-first")
	b := verified(t, db, publish("A", 2, 3481000), "%PDF-second")
	accept(t, db, a, "published")
	oldFile := b
	oldFile.PDF = a.PDF
	oldFile.Key = "old-file"
	accept(t, db, oldFile, "pdf_mismatch")
	changed := b
	changed.Document = proto.Clone(b.Document).(*pb.Document)
	changed.Document.Slip.Add = proto.Int64(3220000)
	changed.Key = "changed-fields"
	accept(t, db, changed, "pdf_mismatch")
	check := func(ver uint32, available bool) {
		t.Helper()
		month, err := m.Month(profile(1), connect.NewRequest(&pb.MonthRequest{Period: "2026-11"}))
		if err != nil || len(month.Msg.Documents) != 1 {
			t.Fatal("month", err)
		}
		d := month.Msg.Documents[0]
		if d.Version != ver || d.HasPdf != available {
			t.Fatal("wrong revision or availability")
		}
	}
	check(1, true)
	request := connect.NewRequest(&pb.DownloadRequest{Period: "2026-11", Id: "A", Version: 2})
	_, err := m.Download(profile(1), request)
	code(t, err, connect.CodeNotFound)
	accept(t, db, b, "corrected")
	check(2, true)
	res, err := m.Download(profile(1), request)
	if err != nil || string(res.Msg.Pdf) != string(b.PDF) {
		t.Fatal("wrong PDF", err)
	}
	// Simulate an inconsistent attachment already stored before the upgrade.
	if _, err := db.Exec("UPDATE revisions SET pdf=$1 WHERE doc='A' AND version=2", a.PDF); err != nil {
		t.Fatal(err)
	}
	check(2, false)
	_, err = m.Download(profile(1), request)
	code(t, err, connect.CodeNotFound)
}

func TestApprovedReplacementsNotify(t *testing.T) {
	db := database(t)
	m := &Module{db}
	if _, err := m.PayrollPermissionsSet(profile(6), connect.NewRequest(&pb.PayrollPermissionsSetRequest{
		ProfileId: "00000000-0000-4000-8000-000000000008", ExpectedRevision: proto.Int64(0),
		Grants: []*pb.PayrollGrant{{Permission: unitSummary, UnitId: "nursing"}, {Permission: unitDetail, UnitId: "nursing"}},
	})); err != nil {
		t.Fatal(err)
	}
	const period = "2026-10"
	check := func(version uint32, corrected, paidInFull bool) {
		t.Helper()
		month, err := m.Month(profile(1), connect.NewRequest(&pb.MonthRequest{Period: period}))
		if err != nil || len(month.Msg.Documents) != 1 || month.Msg.Documents[0].Version != version ||
			month.Msg.Documents[0].Corrected != corrected {
			t.Fatalf("wrong payslip revision or badge: %v, %v", month, err)
		}
		overview, err := m.Overview(profile(1), connect.NewRequest(&pb.Empty{}))
		if err != nil {
			t.Fatal(err)
		}
		notices := overview.Msg.Notices
		if corrected {
			if len(notices) != 1 || notices[0].Id != "A" || notices[0].Period != period || notices[0].Version != version {
				t.Fatalf("wrong notice for revision %d: %v", version, notices)
			}
		} else if len(notices) != 0 {
			t.Fatalf("unexpected notice on first publication: %v", notices)
		}
		analytics, err := m.PayrollAnalyticsFetch(profile(8), connect.NewRequest(&pb.PayrollAnalyticsRequest{
			Period: period, UnitId: "nursing", Roster: true,
		}))
		if err != nil || len(analytics.Msg.Documents) != 1 || analytics.Msg.Documents[0].PaidInFull != paidInFull ||
			analytics.Msg.Documents[0].Corrected != corrected || analytics.Msg.Series[9].HasCorrections != corrected {
			t.Fatalf("wrong analytics settlement or correction flag: %v, %v", analytics, err)
		}
	}

	initial := publish("A", 1, 10000)
	initial.Document.Period = period
	initial.Document.Slip.Paid, initial.Document.Slip.Due = proto.Int64(4000), proto.Int64(6000)
	accept(t, db, initial, "published")
	check(1, false, false)

	settled := publish("A", 2, 10000)
	settled.Document.Period = period
	settled.Document.Slip.Paid, settled.Document.Slip.Due = proto.Int64(10000), proto.Int64(0)
	settled.Document.Slip.Payments = []*pb.Row{{Id: "balance", Label: "Final payment", Amount: proto.Int64(6000)}}
	settled = verified(t, db, settled, "%PDF-settlement")
	accept(t, db, settled, "corrected")
	accept(t, db, settled, "corrected")
	replay := settled
	replay.Key = "duplicate-settlement"
	accept(t, db, replay, "stale")
	check(2, true, true)
	file, err := m.Download(profile(1), connect.NewRequest(&pb.DownloadRequest{Period: period, Id: "A", Version: 2}))
	if err != nil || string(file.Msg.Pdf) != "%PDF-settlement" {
		t.Fatalf("settled revision PDF unavailable: %v, %v", file, err)
	}

	unchanged := settled
	unchanged.Key, unchanged.PDF = "next-settlement", nil
	unchanged.Document = proto.CloneOf(settled.Document)
	unchanged.Document.Version = 3
	accept(t, db, unchanged, "corrected")
	check(3, true, true)

	reversed := publish("A", 4, 10000)
	reversed.Document.Period = period
	reversed.Document.Slip.Paid, reversed.Document.Slip.Due = proto.Int64(4000), proto.Int64(6000)
	accept(t, db, reversed, "corrected")
	check(4, true, false)

	amended := publish("A", 5, 12000)
	amended.Key = "settled-A-5"
	amended.Document.Period = period
	amended.Document.Slip.Paid, amended.Document.Slip.Due = proto.Int64(12000), proto.Int64(0)
	accept(t, db, amended, "corrected")
	check(5, true, true)

	// Simulate a volume where the old migration also hid a genuine earnings change.
	if _, err := db.Exec("UPDATE revisions SET corrected = false WHERE doc='A' AND version IN (2,5)"); err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile("migrations/010.sql")
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := db.Exec(string(migration)); err != nil {
			t.Fatal(err)
		}
		check(5, true, true)
		var firstCorrected, settledCorrected, validPDF bool
		if err := db.QueryRow(`SELECT initial.corrected, settled.corrected,
 pdf_matches(settled.doc,settled.version,settled.period,settled.owner,settled.person,settled.assignment,settled.unit,settled.document,settled.pdf)
 FROM revisions initial JOIN revisions settled USING (doc)
 WHERE initial.doc='A' AND initial.version=1 AND settled.version=2`).Scan(&firstCorrected, &settledCorrected, &validPDF); err != nil {
			t.Fatal(err)
		}
		if firstCorrected || !settledCorrected || !validPDF {
			t.Fatalf("wrong migration result: first corrected=%t settlement corrected=%t valid PDF=%t", firstCorrected, settledCorrected, validPDF)
		}
	}
}

func TestStatusesBelongToAppointments(t *testing.T) {
	db := database(t)
	_, err := db.Exec(`INSERT INTO mappings SELECT person,'extra',unit,owner FROM mappings WHERE person='person-a' AND assignment='main'`)
	if err != nil {
		t.Fatal(err)
	}
	m := &Module{db}
	statuses := func() []*pb.Status {
		t.Helper()
		res, err := m.Month(profile(1), connect.NewRequest(&pb.MonthRequest{Period: "2026-11"}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Statuses
	}
	first := Event{Kind: "pending", Key: "one", Person: "person-a", Unit: "nursing", Assignment: "main",
		Document: &pb.Document{Version: 5, Period: "2026-11", Job: "Ассистент"}}
	second := first
	second.Key = "two"
	second.Assignment = "extra"
	second.Kind = "awaiting"
	second.Document = &pb.Document{Version: 1, Period: "2026-11", Expected: "2026-12-10", Job: "Доцент"}
	accept(t, db, first, "pending")
	accept(t, db, second, "awaiting")
	if len(statuses()) != 2 {
		t.Fatal("overlapping streams")
	}
	accept(t, db, publish("A", 1, 100), "published")
	first.Key = "repeat"
	accept(t, db, first, "stale")
	s := statuses()
	if len(s) != 1 || s[0].Kind != "awaiting" || s[0].Job != "Доцент" || s[0].Expected != "2026-12-10" {
		t.Fatal("other appointment lost")
	}
	b := publish("B", 1, 200)
	b.Assignment = "extra"
	accept(t, db, b, "published")
	if len(statuses()) != 0 {
		t.Fatal("completed appointment still waiting")
	}
}

func TestInvalidPeriodInExchangeHistory(t *testing.T) {
	db := database(t)
	m := &Module{db}
	bad := publish("bad", 1, 100)
	bad.Document.Period = "2026-13"
	accept(t, db, bad, "invalid_period")
	accept(t, db, bad, "invalid_period")
	accept(t, db, publish("good", 1, 100), "published")
	mon, err := m.Monitor(profile(3), connect.NewRequest(&pb.LogRequest{}))
	if err != nil || len(mon.Msg.Events) != 2 {
		t.Fatal("missing or duplicate event", err)
	}
	e := mon.Msg.Events[1]
	if e.Id != "bad" || e.Period != "" || e.Result != "invalid_period" || mon.Msg.Units[0].Failure == "" {
		t.Fatal("missing reason or time")
	}
}
