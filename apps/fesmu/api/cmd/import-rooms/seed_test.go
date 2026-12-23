package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

func seedDB(t *testing.T) *pgx.Conn {
	t.Helper()
	db := importDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(sql string) { t.Helper(); _, err := db.Exec(ctx, sql); must(err) }
	for _, pattern := range []string{"../../migrations/infrastructure/*.sql", "../../../../../services/facilities/api/migrations/*.sql"} {
		files, err := filepath.Glob(pattern)
		must(err)
		for _, path := range files {
			sql, err := os.ReadFile(path)
			must(err)
			exec(strings.Split(string(sql), "-- +goose Down")[0])
		}
	}
	return db
}

func TestSeedPostgres(t *testing.T) {
	db := seedDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(sql string) { t.Helper(); _, err := db.Exec(ctx, sql); must(err) }
	check := func(sql string) {
		t.Helper()
		var ok bool
		must(db.QueryRow(ctx, sql).Scan(&ok))
		if !ok {
			t.Fatal(sql)
		}
	}
	dir := t.TempDir()
	seed := func(name string, apply bool) error {
		return run(ctx, options{apply: apply, seed: true}, planFile, filepath.Join(dir, name), "")
	}
	exec("SET TIME ZONE 'UTC'")
	check("SELECT count(*)=207 FROM infrastructures")
	check("SELECT count(*)=0 FROM inventories")
	check("SELECT count(*)=4 AND count(room_id)=0 FROM halls")
	check("SELECT count(*)=63 FROM hall_bookings")
	exec("UPDATE room_types SET code='missing' WHERE code='office'")
	if err := seed("no-type", true); err == nil || !strings.Contains(err.Error(), "missing Facilities room type: office") {
		t.Fatal(err)
	}
	exec("UPDATE room_types SET code='office' WHERE code='missing'")
	exec("UPDATE infrastructures SET floor=NULL WHERE title='ауд. 100'")
	if err := seed("no-floor", true); err == nil || !strings.Contains(err.Error(), "cannot bootstrap") {
		t.Fatal(err)
	}
	exec("UPDATE infrastructures SET floor=1 WHERE title='ауд. 100'")
	var altered plan
	must(readJSON(planFile, &altered))
	for i, r := range altered.Floors[1].Rooms {
		if r.Number == "205" {
			altered.Floors[1].Rooms[i].Number = "207А"
			break
		}
	}
	data, err := json.Marshal(altered)
	must(err)
	wrongPlan := filepath.Join(dir, "plan.json")
	must(os.WriteFile(wrongPlan, data, 0600))
	if err := run(ctx, options{seed: true}, wrongPlan, filepath.Join(dir, "wrong-duplicate"), ""); err == nil || !strings.Contains(err.Error(), "seed contours") {
		t.Fatal("expected rejection of a second contour for 207А instead of 205", err)
	}
	must(seed("preview", false))
	check("SELECT NOT EXISTS(SELECT FROM sites) AND NOT EXISTS(SELECT FROM room_versions)")
	exec(`CREATE FUNCTION check_room_lock() RETURNS trigger LANGUAGE plpgsql AS $$
	BEGIN
		IF NOT EXISTS (SELECT FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
			AND objid=748595201 AND mode='ExclusiveLock' AND granted) THEN
			RAISE EXCEPTION 'missing Facilities write lock';
		END IF;
		RETURN NEW;
	END; $$;
	CREATE TRIGGER check_room_lock BEFORE INSERT ON room_versions FOR EACH ROW EXECUTE FUNCTION check_room_lock();
	CREATE FUNCTION refuse_links() RETURNS trigger LANGUAGE plpgsql AS $$
	BEGIN RAISE EXCEPTION 'simulate portal commit failure'; END; $$;
	CREATE CONSTRAINT TRIGGER refuse_links AFTER INSERT ON room_links DEFERRABLE INITIALLY DEFERRED
	FOR EACH ROW EXECUTE FUNCTION refuse_links()`)
	if err := seed("apply-01", true); err == nil || !strings.Contains(err.Error(), "simulate portal commit failure") {
		t.Fatal(err)
	}
	check("SELECT count(*)=0 FROM room_links")
	check("SELECT count(*)=1 AND bool_and(address='' AND floors='[1,2,3,4,5]') FROM sites")
	check(`SELECT count(*)=207 AND count(profile)=0 AND count(details->'typeCode')=3
		AND NOT bool_or(details ?| array['ownership','capacity','equipment'])
		AND count(details->'purpose')=63 AND count(*) FILTER (WHERE details->>'purpose'='ROOM_PURPOSE_TEACHING')=63
		AND count(details->'departments')=58
		AND count(*) FILTER (WHERE details ? 'purpose' AND NOT details ? 'departments'
			AND details->>'roomNumber' IN ('107','111','330','512','522'))=5
		FROM room_versions`)
	check(`SELECT count(*)=1 FROM current_rooms WHERE details->>'roomNumber'='241'
		AND details->'departments'='{"ids":[14]}' AND details->>'purpose'='ROOM_PURPOSE_TEACHING'`)
	check(`SELECT count(*)=5 AND NOT bool_or(details ?| array['purpose','departments'])
		FROM current_rooms WHERE details->>'roomNumber' IN ('205','207А','210А','229А','241А')`)
	exec("DROP TRIGGER refuse_links ON room_links")
	exec(`CREATE TEMP TABLE missing_source AS SELECT * FROM infrastructures WHERE title='ауд. 100';
		DELETE FROM infrastructures WHERE title='ауд. 100'`)
	if err := seed("retry-incomplete", true); err == nil || !strings.Contains(err.Error(), "complete building 1") {
		t.Fatal("accepted incomplete source on retry", err)
	}
	check("SELECT count(*)=0 FROM room_links")
	exec("INSERT INTO infrastructures SELECT * FROM missing_source")
	if err := seed("apply-01", true); !os.IsExist(err) {
		t.Fatal("manifest overwritten", err)
	}
	check("SELECT count(*)=0 FROM room_links")
	must(seed("retry-01", true))
	check(`SELECT count(*)=207 AND bool_and(l.source=to_jsonb(i) AND details->>'name'=i.title
		AND details->>'description'=i.description AND (details->>'floor')::int=i.floor
		AND details->>'roomNumber' IS NOT DISTINCT FROM CASE WHEN i.room IS NOT NULL THEN replace(i.title,'ауд. ','') END
		AND details->>'typeCode' IS NOT DISTINCT FROM CASE i.location WHEN 1 THEN 'office' WHEN 5 THEN 'common_area' END)
		FROM infrastructures i JOIN room_links l ON l.legacy_id=i.id JOIN current_rooms USING(room_id)`)
	must(seed("repeat", true))
	check("SELECT count(*)=207 FROM room_versions")
	for _, name := range []string{"retry-01", "apply-01"} {
		must(run(ctx, options{apply: true, archive: true}, "", "", filepath.Join(dir, name)))
	}
	check("SELECT count(*)=0 FROM room_links")
	check("SELECT count(*)=207 AND bool_and(archived) FROM current_rooms")
	check("SELECT count(*)=414 FROM room_versions")
	if err := seed("after-archive", true); err == nil || !strings.Contains(err.Error(), "cannot bootstrap") {
		t.Fatal("retried seed with archived rooms", err)
	}
	check("SELECT count(*)=0 FROM room_links")
}

func TestRetryAfterRenumbering(t *testing.T) {
	var p plan
	if err := readJSON(planFile, &p); err != nil {
		t.Fatal(err)
	}
	first := site{ID: seedSiteID, Name: "Корпус 1", Floors: []int{1}}
	s := source{ID: 1, Title: "ауд. 100", Room: 100, Description: "Учебный корпус № 1, 1 этаж", Floor: new(1)}
	for _, id := range []string{"building-1-legacy-2", "manual"} {
		m := manifest{Sites: []site{first}, Sources: []source{s}, Assets: []asset{{Legacy: &s.ID}}, Rooms: []room{
			{ID: "building-1-legacy-1", SiteID: first.ID, RoomNumber: "101", Floor: new(1)},
			{ID: id, SiteID: first.ID, RoomNumber: "100", Floor: new(1)},
		}}
		m.match(p, nil, true)
		m.assign()
		if m.Links[0].RoomID != "" || m.Links[0].Issue == "" || m.Assets[0].Target != "" {
			t.Fatal(m.Links, m.Assets)
		}
	}
	first.Archived = true
	m := manifest{Sites: []site{first, {ID: "another", Name: "Корпус 1"}}}
	if m.prepareSeed(nil) == nil {
		t.Fatal("replaced archived building")
	}
}

func TestUpgradePreviousSeedPostgres(t *testing.T) {
	db := seedDB(t)
	ctx := t.Context()
	dir := t.TempDir()
	exec := func(sql string) {
		t.Helper()
		if _, err := db.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	seed := func(name string, apply bool, updates int) {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := run(ctx, options{apply: apply, seed: true}, planFile, path, ""); err != nil {
			t.Fatal(err)
		}
		var m manifest
		if err := readJSON(path, &m); err != nil {
			t.Fatal(err)
		}
		for _, l := range m.Links {
			if l.Update != nil {
				if !l.Existing || l.Create != nil {
					t.Fatal(l.Key)
				}
				updates--
			}
		}
		if updates != 0 {
			t.Fatalf("%s: unexpected update count, difference %d", name, updates)
		}
	}
	seed("setup", true, 0)
	// Reproduce the old seed, a manual revision, an explicit removal and a divergent projection.
	exec(`UPDATE room_versions SET details=details-'purpose'-'departments';
		UPDATE room_current SET details=details-'purpose'-'departments';
		INSERT INTO room_versions(room_id,details,archived)
		SELECT room_id,details||'{"purpose":"ROOM_PURPOSE_TEACHING","departments":{"ids":[9,13]},"capacity":21}',false
		FROM current_rooms WHERE details->>'roomNumber'='332';
		INSERT INTO room_versions(room_id,details,archived)
		SELECT room_id,details,false FROM current_rooms WHERE details->>'roomNumber'='336';
		UPDATE room_current SET details=details||'{"purpose":"ROOM_PURPOSE_NON_TEACHING"}' WHERE details->>'roomNumber'='338';
		UPDATE room_versions SET profile='{"areaM2":17}' WHERE details->>'roomNumber'='341';
		CREATE TEMP TABLE before_seed AS SELECT * FROM current_rooms`)
	seed("preview", false, 59)
	seed("upgrade", true, 59)
	seed("repeat", true, 0)
	var ok bool
	if err := db.QueryRow(ctx, `SELECT (SELECT count(*) FROM room_versions)=268
		AND count(*) FILTER (WHERE c.revision=b.revision AND c.details=b.details)=148
		AND count(*) FILTER (WHERE c.details->>'roomNumber' IN ('332','336','338','341','241А')
			AND c.revision=b.revision AND c.details=b.details)=5
		AND count(*) FILTER (WHERE c.revision<>b.revision AND c.details->>'purpose'='ROOM_PURPOSE_TEACHING'
			AND c.details-'purpose'-'departments'=b.details)=59
		FROM current_rooms c JOIN before_seed b USING(room_id)`).Scan(&ok); err != nil || !ok {
		t.Fatal("unexpected changes to previous seed", err)
	}
}
