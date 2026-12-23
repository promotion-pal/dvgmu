package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

const planFile = "../../../web/src/widgets/infrastructure/model/building-1.json"

func TestMapping(t *testing.T) {
	var p plan
	if err := readJSON(planFile, &p); err != nil {
		t.Fatal(err)
	}
	s := source{ID: 99, Title: "ауд. 210А", Description: "Учебный корпус № 1, 2 этаж", Floor: new(2), Room: 210}
	campus := site{ID: "first", Name: "Корпус №1", Floors: []int{2}}
	valid := room{ID: "good", SiteID: "first", Floor: new(2), RoomNumber: "No. 210а"}
	for _, change := range []string{"exact", "other floor", "no floor", "archived", "no proof", "duplicate site", "duplicate number", "duplicate source", "mismatched suffix", "no title", "unconfirmed name", "name only", "reserved ID"} {
		t.Run(change, func(t *testing.T) {
			m := manifest{Sites: []site{campus}, Sources: []source{s}, Rooms: []room{valid, {ID: "other", SiteID: "second", RoomNumber: "210А", Floor: new(2)}}}
			switch change {
			case "name only":
				m.Rooms[0].RoomNumber = ""
				m.Rooms[0].Name = "Аудитория №210А"
			case "reserved ID":
				m.Rooms = nil
				m.reserved = map[string]bool{"building-1-legacy-99": true}
			case "other floor":
				m.Rooms[0].Floor = new(3)
			case "no floor":
				m.Rooms[0].Floor = nil
			case "archived":
				m.Rooms[0].Archived = true
			case "no proof":
				m.Sources[0].Description = ""
			case "duplicate site":
				m.Sites = append(m.Sites, campus)
			case "duplicate number":
				m.Rooms[1].SiteID = "first"
			case "duplicate source":
				m.Sources = append(m.Sources, s)
			case "mismatched suffix":
				m.Sources[0].Room = 211
			case "no title":
				m.Sources[0].Title = ""
			case "unconfirmed name":
				m.Sources[0].Title = "Акустика"
			}
			m.match(p, nil, true)
			if change == "exact" {
				if m.Links[0].RoomID != "good" {
					t.Fatal(m.Links)
				}
			} else if m.Links[0].Issue == "" || m.Links[0].RoomID != "" {
				t.Fatal(m.Links)
			}
		})
	}
}

func TestFloorMapping(t *testing.T) {
	var p plan
	if err := readJSON(planFile, &p); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name              string
		legacy, facility  *int
		wantLink, wantMap bool
	}{
		{"matching floor", new(1), new(1), true, true},
		{"matching zero", new(0), new(0), true, false},
		{"zero to missing", new(0), nil, false, true},
		{"missing to zero", nil, new(0), false, false},
		{"both missing", nil, nil, false, true},
		{"explicit zero", new(1), new(0), false, false},
		{"wrong floor", new(1), new(2), false, false},
		{"map only", new(1), nil, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := source{ID: 1, Title: "ауд. 101", Room: 101, Floor: tc.legacy, Description: "Учебный корпус № 1, 0 этаж"}
			if tc.legacy != nil {
				s.Description = fmt.Sprintf("Учебный корпус № 1, %d этаж", *tc.legacy)
			}
			r := room{ID: "test-101", SiteID: "first", RoomNumber: "101", Floor: tc.facility}
			for _, existing := range []map[int64]string{nil, {s.ID: r.ID}} {
				m := manifest{Sites: []site{{ID: "first", Name: "Корпус 1", Floors: []int{0, 1, 2}}},
					Sources: []source{s}, Rooms: []room{r}, Assets: []asset{{Legacy: &s.ID}}}
				m.match(p, existing, true)
				m.assign()
				l, a := m.Links[0], m.Assets[0]
				if l.Existing != (existing != nil) || l.Create != nil || (tc.legacy == nil && l.Key != "") {
					t.Fatalf("existing=%v link=%+v", existing, l)
				}
				if tc.wantLink {
					if l.RoomID != r.ID || l.Issue != "" || a.Target != r.ID || a.Reason != "" {
						t.Fatalf("expected assignment, link=%+v asset=%+v", l, a)
					}
				} else if l.RoomID != existing[s.ID] || l.Issue == "" || a.Target != "" || a.Reason != l.Issue {
					t.Fatalf("expected review, link=%+v asset=%+v", l, a)
				}
				want := contour{Floor: 1, Key: "1:101", Status: "unmatched"}
				if tc.wantMap {
					want.Status, want.RoomID = "linked", r.ID
					if tc.wantLink {
						want.LegacyID = s.ID
					}
				}
				i := slices.IndexFunc(m.Contours, func(c contour) bool { return c.Key == want.Key })
				if i < 0 {
					t.Fatal("missing contour 1:101")
				}
				want.Index = m.Contours[i].Index
				if m.Contours[i] != want {
					t.Fatalf("got %+v, want %+v", m.Contours[i], want)
				}
			}
		})
	}
}

func TestNamedRoomFloorConflict(t *testing.T) {
	var p plan
	if err := readJSON(planFile, &p); err != nil {
		t.Fatal(err)
	}
	for _, floor := range []*int{nil, new(0), new(2)} {
		m := manifest{
			Sites:   []site{{ID: "first", Name: "Корпус 1", Floors: []int{0, 1, 2}}},
			Sources: []source{{ID: 39, Title: "Библиотека", Floor: new(1), Description: "Учебный корпус № 1, 1 этаж"}},
			Rooms:   []room{{ID: "library", SiteID: "first", Name: "Библиотека", Floor: floor}},
		}
		m.match(p, nil, true)
		if l := m.Links[0]; l.Issue == "" || l.RoomID != "" || l.Create != nil {
			t.Fatal(l)
		}
	}
}

func TestConfirmedNumberOutsidePlan(t *testing.T) {
	var p plan
	if err := readJSON(planFile, &p); err != nil {
		t.Fatal(err)
	}
	m := manifest{
		Sites: []site{{ID: "first", Name: "Корпус 1", Floors: []int{2}}},
		Sources: []source{
			{ID: 1, Title: "ауд. 999А", Room: 999, Floor: new(2), Description: "Учебный корпус № 1, 2 этаж"},
			{ID: 2, Title: "ауд. 998", Room: 998, Floor: new(2), Description: "Учебный корпус № 1, 2 этаж"},
		},
		Rooms: []room{{ID: "stable", SiteID: "first", Floor: new(2), RoomNumber: "№ 999а"}},
	}
	m.match(p, nil, true)
	if m.Links[0].RoomID != "stable" || m.Links[1].RoomID != "" || len(m.Rooms) != 1 {
		t.Fatal(m.Links)
	}
}

func importDB(t *testing.T) *pgx.Conn {
	t.Helper()
	dsn := os.Getenv("ROOM_IMPORT_TEST_DSN")
	if dsn == "" {
		t.Skip("set ROOM_IMPORT_TEST_DSN for isolated PostgreSQL")
	}
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	schema := fmt.Sprintf("qa_facreplace_a4v_%d", os.Getpid())
	db, err := pgx.Connect(ctx, dsn)
	must(err)
	t.Cleanup(func() { db.Close(context.Background()) })
	exec := func(sql string) { t.Helper(); _, err := db.Exec(ctx, sql); must(err) }
	exec("CREATE SCHEMA " + schema)
	t.Cleanup(func() { _, err := db.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); must(err) })
	exec("SET search_path=" + schema)
	for _, name := range []string{"ROOM_IMPORT_PORTAL_DSN", "ROOM_IMPORT_FACILITIES_DSN"} {
		sep := "?"
		if strings.Contains(dsn, "?") {
			sep = "&"
		}
		t.Setenv(name, dsn+sep+"search_path="+schema)
	}
	return db
}

func TestImportPostgres(t *testing.T) {
	db := importDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(sql string) { t.Helper(); _, err := db.Exec(ctx, sql); must(err) }
	file := func(path string) string { b, err := os.ReadFile(path); must(err); return string(b) }
	up := func(path string) { exec(strings.Split(file(path), "-- +goose Down")[0]) }
	const migration = "../../migrations/infrastructure/"
	up(migration + "20260912063019_init.sql")
	up(migration + "20261019100000_infrastructure_building1_seed.sql")
	exec(`INSERT INTO inventories(title,inventory_number,infrastructure_id,purchase_price,purchase_date,responsible_user_id)
  SELECT 'Asset',n::text,CASE n WHEN 1 THEN (SELECT id FROM infrastructures WHERE title='ауд. 205') WHEN 2 THEN 9999 WHEN 3 THEN 0 WHEN 5 THEN 1 END,38600.50,now(),123 FROM generate_series(1,5) n;
 CREATE TEMP TABLE originals AS SELECT * FROM inventories;`)
	up(migration + "20261223100000_inventory_room.sql")
	up(migration + "20261223110000_room_mapping.sql")
	exec("UPDATE inventories SET room_id='test-101' WHERE id=5; CREATE TABLE halls(room_id text)")
	files, err := filepath.Glob("../../../../../services/facilities/api/migrations/*.sql")
	must(err)
	for _, f := range files {
		up(f)
	}
	exec(file("../../../../../dev/test-seed/facilities.sql"))

	dir := t.TempDir()
	invoke := func(name string, apply, create bool) manifest {
		path := filepath.Join(dir, name)
		must(run(ctx, options{apply: apply, create: create}, planFile, path, ""))
		var m manifest
		must(readJSON(path, &m))
		return m
	}
	check := func(sql string) {
		t.Helper()
		var ok bool
		must(db.QueryRow(ctx, sql).Scan(&ok))
		if !ok {
			t.Fatal(sql)
		}
	}
	limited := invoke("limited", false, true)
	for i, f := range limited.Floors {
		if f.Linked != []int{39, 50, 0, 0, 0}[i] {
			t.Fatal(f)
		}
	}
	for i, l := range limited.Links {
		if *limited.Sources[i].Floor > 2 && (l.RoomID != "" || l.Issue == "") {
			t.Fatal(l)
		}
	}
	if err := run(ctx, options{seed: true}, planFile, filepath.Join(dir, "seed-on-live"), ""); err == nil {
		t.Fatal("bootstrapped an existing site")
	}
	exec("UPDATE sites SET floors='[1,2,3,4,5]'")
	before := invoke("before", false, false)
	if before.Floors[0].Linked != 4 || before.Floors[1].Linked != 3 {
		t.Fatal(before.Floors)
	}
	invoke("preview", false, true)
	check("SELECT count(*)=67 FROM room_versions")
	check("SELECT count(*)=0 FROM room_links")
	m := invoke("apply", true, true)
	if len(m.Links) != 207 || len(m.Contours) != 341 {
		t.Fatal(len(m.Links), len(m.Contours))
	}
	for i, n := range []int{39, 50, 57, 33, 29} {
		if m.Floors[i].Linked != n {
			t.Fatal(m.Floors)
		}
	}
	check("SELECT count(*)=207 FROM room_links")
	check("SELECT count(*)=5 AND bool_and(to_jsonb(o)=to_jsonb(i)-'room_id'-'room_mapping_issue') FROM inventories i JOIN originals o USING(id)")
	check("SELECT count(*)=3 FROM inventories WHERE room_id IS NULL AND room_mapping_issue IS NOT NULL")
	check("SELECT room_id='test-101' FROM inventories WHERE id=5")
	check("SELECT i.room_id=r.room_id FROM inventories i JOIN current_rooms r ON r.details->>'roomNumber'='205' WHERE i.id=1")
	again := invoke("repeat", true, true)
	for _, a := range again.Assets {
		if a.Changed {
			t.Fatal(a)
		}
	}
	check("SELECT count(*)=267 FROM room_versions")
	reverse := func(archive bool) error {
		return run(ctx, options{apply: true, archive: archive}, "", "", filepath.Join(dir, "apply"))
	}
	exec("INSERT INTO halls(room_id) SELECT room_id FROM inventories WHERE id=1")
	if reverse(true) == nil {
		t.Fatal("archived a linked hall")
	}
	check("SELECT count(*)=207 FROM room_links")
	exec("DELETE FROM halls")
	exec("UPDATE inventories SET room_id='test-102' WHERE id=1")
	if reverse(false) == nil {
		t.Fatal("overwrote a manual room assignment")
	}
	check("SELECT room_id='test-102' FROM inventories WHERE id=1")
	exec("UPDATE inventories SET room_id=(SELECT room_id FROM room_links WHERE legacy_id=infrastructure_id) WHERE id=1")
	exec("INSERT INTO inventories(title,inventory_number,room_id) SELECT 'Manual','manual',room_id FROM inventories WHERE id=1")
	if reverse(true) == nil {
		t.Fatal("archived a room with a new asset")
	}
	check("SELECT count(*)=207 FROM room_links")
	exec("DELETE FROM inventories WHERE inventory_number='manual'")
	exec("UPDATE inventories SET title='manual' WHERE id=1")
	if reverse(true) == nil {
		t.Fatal("overwrote manual change")
	}
	exec("UPDATE inventories SET title='Asset' WHERE id=1")
	must(reverse(false))
	check("SELECT count(*)=0 FROM room_links")
	check("SELECT count(*)=4 FROM inventories WHERE room_id IS NULL AND room_mapping_issue IS NULL")
	// Facilities committed, portal pending: retry must reuse every ID.
	invoke("recover", true, true)
	check("SELECT count(*)=267 FROM room_versions")
	must(reverse(true))
	check("SELECT count(*)=200 FROM current_rooms WHERE archived")
	check("SELECT count(*)=0 FROM room_links")

	exec(`UPDATE sites SET floors='[0,1,2,3,4,5]';
 INSERT INTO infrastructures(id,title,description,floor,room) VALUES
 (901,'ауд. 901','Учебный корпус № 1, 0 этаж',0,901),
 (902,'ауд. 902','Учебный корпус № 1, 0 этаж',0,902),
 (903,'ауд. 903','Учебный корпус № 1, 0 этаж',NULL,903),
 (904,'ауд. 904','Учебный корпус № 1, 0 этаж',0,904);
 INSERT INTO inventories(title,inventory_number,infrastructure_id)
 SELECT title,'X-'||id,id FROM infrastructures WHERE id>=901;
 INSERT INTO room_versions(room_id,details,archived)
 SELECT 'r'||n,jsonb_build_object('id','r'||n,'siteId','test-campus','roomNumber',n::text) ||
 CASE n WHEN 902 THEN '{}'::jsonb WHEN 904 THEN '{"floor":null}' ELSE '{"floor":0}' END,false
 FROM generate_series(901,904) n;
 INSERT INTO room_versions(room_id,details,archived)
 SELECT room_id,details||'{"floor":0}',false FROM current_rooms WHERE room_id='test-101'`)
	edge := invoke("edge", true, false)
	check("SELECT count(*)=1 AND bool_and(legacy_id=901 AND room_id='r901' AND source->>'floor'='0') FROM room_links WHERE legacy_id>=901")
	check("SELECT room_id='r901' AND room_mapping_issue IS NULL FROM inventories WHERE inventory_number='X-901'")
	check("SELECT count(*)=3 FROM inventories WHERE infrastructure_id BETWEEN 902 AND 904 AND room_id IS NULL AND room_mapping_issue <> ''")
	if !slices.ContainsFunc(edge.Contours, func(c contour) bool {
		return c.Key == "1:101" && c.Status == "unmatched" && c.RoomID == ""
	}) {
		t.Fatal("expected unmatched contour 1:101")
	}
	for _, a := range invoke("edge-repeat", true, false).Assets {
		if a.Changed {
			t.Fatal(a)
		}
	}
	must(run(ctx, options{apply: true}, "", "", filepath.Join(dir, "edge")))
	check("SELECT count(*)=0 FROM room_links")
	check("SELECT count(*)=4 FROM inventories WHERE infrastructure_id BETWEEN 901 AND 904 AND room_id IS NULL AND room_mapping_issue IS NULL")

	down := func(filename string) string { return strings.Split(file(migration+filename), "-- +goose Down")[1] }
	exec(down("20261223110000_room_mapping.sql"))
	if _, err := db.Exec(ctx, down("20261223100000_inventory_room.sql")); err == nil {
		t.Fatal("discarded existing Facilities ID")
	}
	check("SELECT room_id='test-101' FROM inventories WHERE id=5")
}
