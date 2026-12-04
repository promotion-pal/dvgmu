package salaria

import (
	"database/sql"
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
