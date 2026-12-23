package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
)

type asset struct {
	ID             int64
	Legacy         *int64  `json:"infrastructure_id"`
	Room           *string `json:"room_id"`
	Issue          *string `json:"room_mapping_issue"`
	Raw            json.RawMessage
	Target, Reason string
	Changed        bool
}

func (m *manifest) assign() {
	links := map[int64]link{}
	for _, l := range m.Links {
		links[l.LegacyID] = l
	}
	active := map[string]bool{}
	for _, s := range m.Sites {
		active[s.ID] = !s.Archived
	}
	rooms := map[string]room{}
	for _, r := range m.Rooms {
		rooms[r.ID] = r
	}
	for i := range m.Assets {
		a := &m.Assets[i]
		var l link
		if a.Legacy != nil {
			l = links[*a.Legacy]
		}
		switch {
		case a.Room != nil:
			r, ok := rooms[*a.Room]
			if !ok || r.Archived || (r.SiteID != "" && !active[r.SiteID]) {
				a.Reason = "Текущее помещение отсутствует или архивировано"
			} else if a.Legacy != nil && (l.RoomID != *a.Room || l.Issue != "") {
				a.Reason = "Текущее назначение отличается от прежнего"
			}
			continue
		case a.Legacy == nil:
			a.Reason = "В источнике не указано помещение"
		case *a.Legacy <= 0:
			a.Reason = "Некорректный прежний идентификатор"
		case l.LegacyID == 0:
			a.Reason = "Прежнее помещение отсутствует"
		case l.Issue != "":
			a.Reason = l.Issue
		default:
			a.Target = l.RoomID
		}
		a.Changed = a.Target != "" || a.Issue == nil || *a.Issue != a.Reason
	}
}

func readJSON(path string, value any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, value)
}

func save(path string, m *manifest) error {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer file.Close()
	out := json.NewEncoder(file)
	out.SetIndent("", "  ")
	if err = out.Encode(m); err != nil {
		return err
	}
	return file.Sync()
}

func main() {
	apply := flag.Bool("apply", false, "commit changes (default dry run)")
	create := flag.Bool("create-missing", false, "create confirmed plan rooms with unknown purpose and ownership")
	seed := flag.Bool("seed", false, "bootstrap building 1 from the complete historical seed or retry that import")
	planPath := flag.String("plan", "../web/src/widgets/infrastructure/model/building-1.json", "plan JSON")
	report := flag.String("manifest", "", "new private JSON report and rollback file")
	rollback := flag.String("rollback", "", "reverse portal assignments from an apply manifest")
	archive := flag.Bool("archive-created", false, "also archive unchanged imported rooms after external dependency review")
	flag.Parse()
	if *seed && *create || *rollback == "" && *report == "" || *rollback != "" && (*create || *seed || *report != "") || *archive && *rollback == "" || flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if err := run(ctx, options{apply: *apply, create: *create, archive: *archive, seed: *seed}, *planPath, *report, *rollback); err != nil {
		log.Fatal(err)
	}
}

func open(ctx context.Context, name string) (*pgx.Conn, error) {
	dsn := os.Getenv(name)
	if dsn == "" {
		return nil, fmt.Errorf("set %s", name)
	}
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return nil, fmt.Errorf("cannot connect using %s", name)
	}
	return conn, nil
}

type options struct{ apply, create, archive, seed bool }

func run(ctx context.Context, opt options, planPath, report, rollback string) error {
	portal, err := open(ctx, "ROOM_IMPORT_PORTAL_DSN")
	if err != nil {
		return err
	}
	defer portal.Close(ctx)
	facilities, err := open(ctx, "ROOM_IMPORT_FACILITIES_DSN")
	if err != nil {
		return err
	}
	defer facilities.Close(ctx)
	p, err := portal.Begin(ctx)
	if err != nil {
		return err
	}
	defer p.Rollback(ctx)
	f, err := facilities.Begin(ctx)
	if err != nil {
		return err
	}
	defer f.Rollback(ctx)
	if opt.apply {
		if _, err = p.Exec(ctx, "SET LOCAL TIME ZONE 'UTC'; SET LOCAL lock_timeout='10s'; LOCK inventories, infrastructures, room_links, halls IN SHARE ROW EXCLUSIVE MODE"); err != nil {
			return err
		}
		if _, err = f.Exec(ctx, `SET LOCAL TIME ZONE 'UTC'; SET LOCAL lock_timeout='10s';
			SELECT pg_advisory_xact_lock(748595201);
			LOCK sites, room_versions, room_current, room_types IN SHARE ROW EXCLUSIVE MODE`); err != nil {
			return err
		}
	} else {
		for _, tx := range []pgx.Tx{p, f} {
			if _, err = tx.Exec(ctx, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY; SET LOCAL TIME ZONE 'UTC'"); err != nil {
				return err
			}
		}
	}
	var m manifest
	if rollback != "" {
		if err = readJSON(rollback, &m); err != nil {
			return err
		}
		if err = m.reverse(ctx, p, f, opt.apply, opt.archive); err != nil {
			return err
		}
		if opt.apply {
			if err = p.Commit(ctx); err != nil {
				return err
			}
			if err = f.Commit(ctx); err != nil {
				return fmt.Errorf("portal restored, check Facilities and retry rollback: %w", err)
			}
		}
		fmt.Println("rollback checked, applied:", opt.apply)
		return nil
	}
	m.Apply = opt.apply
	var geometry plan
	if err = readJSON(planPath, &geometry); err != nil {
		return err
	}
	if len(geometry.Floors) == 0 {
		return errors.New("empty plan")
	}
	if err = m.load(ctx, p, f, geometry, opt); err != nil {
		return err
	}
	m.assign()
	if opt.apply {
		if err = m.write(ctx, p, f); err != nil {
			return err
		}
	}
	if err = save(report, &m); err != nil {
		return err
	}
	if opt.apply {
		if err = f.Commit(ctx); err != nil {
			return fmt.Errorf("check Facilities before retry: %w", err)
		}
		if err = p.Commit(ctx); err != nil {
			return fmt.Errorf("Facilities committed, rerun with a fresh manifest: %w", err)
		}
	}
	for _, c := range m.Floors {
		fmt.Printf("%+v\n", c)
	}
	var created, mapped, assigned, issues, updated int
	for _, l := range m.Links {
		if l.Create != nil {
			created++
		}
		if l.Update != nil {
			updated++
		}
		if l.RoomID != "" && l.Issue == "" {
			mapped++
		}
	}
	for _, a := range m.Assets {
		if a.Target != "" {
			assigned++
		}
		if a.Reason != "" {
			issues++
		}
	}
	fmt.Printf("apply=%t create_site=%t sources=%d linked=%d create=%d assets=%d assign=%d review=%d orphan_links=%d update=%d\n", opt.apply, m.CreateSite != nil, len(m.Links), mapped, created, len(m.Assets), assigned, issues, len(m.OrphanLinks), updated)
	return nil
}

func rows(ctx context.Context, tx pgx.Tx, query string, scan func(pgx.Rows) error) error {
	result, err := tx.Query(ctx, query)
	if err != nil {
		return err
	}
	defer result.Close()
	for result.Next() {
		if err = scan(result); err != nil {
			return err
		}
	}
	return result.Err()
}

func (m *manifest) load(ctx context.Context, p, f pgx.Tx, geometry plan, opt options) error {
	if err := rows(ctx, f, "SELECT to_jsonb(s) FROM sites s ORDER BY id", func(r pgx.Rows) error {
		var s site
		if err := r.Scan(&s); err != nil {
			return err
		}
		m.Sites = append(m.Sites, s)
		return nil
	}); err != nil {
		return err
	}
	if err := rows(ctx, f, "SELECT details,room_id,archived,revision FROM current_rooms ORDER BY room_id", func(r pgx.Rows) error {
		var v room
		var id string
		if err := r.Scan(&v, &id, &v.Archived, &v.Revision); err != nil {
			return err
		}
		if v.ID != id {
			return fmt.Errorf("invalid Facilities record %q", id)
		}
		m.Rooms = append(m.Rooms, v)
		return nil
	}); err != nil {
		return err
	}
	if err := rows(ctx, p, "SELECT to_jsonb(i) FROM infrastructures i ORDER BY id", func(r pgx.Rows) error {
		var s source
		if err := r.Scan(&s.Raw); err != nil {
			return err
		}
		if err := json.Unmarshal(s.Raw, &s); err != nil {
			return err
		}
		m.Sources = append(m.Sources, s)
		return nil
	}); err != nil {
		return err
	}
	if err := rows(ctx, p, "SELECT to_jsonb(i) FROM inventories i ORDER BY id", func(r pgx.Rows) error {
		var a asset
		if err := r.Scan(&a.Raw); err != nil {
			return err
		}
		if err := json.Unmarshal(a.Raw, &a); err != nil {
			return err
		}
		m.Assets = append(m.Assets, a)
		return nil
	}); err != nil {
		return err
	}
	m.reserved = map[string]bool{}
	if err := rows(ctx, p, "SELECT room_id FROM halls WHERE room_id IS NOT NULL UNION SELECT room_id FROM inventories WHERE room_id IS NOT NULL", func(r pgx.Rows) error {
		var id string
		if err := r.Scan(&id); err != nil {
			return err
		}
		m.reserved[id] = true
		return nil
	}); err != nil {
		return err
	}
	m.changedSource = map[int64]bool{}
	links := map[int64]string{}
	if err := rows(ctx, p, "SELECT legacy_id,room_id,source IS DISTINCT FROM to_jsonb(i), i.id IS NULL FROM room_links LEFT JOIN infrastructures i ON legacy_id=i.id ORDER BY legacy_id", func(r pgx.Rows) error {
		var id int64
		var rid string
		var changed, orphan bool
		if err := r.Scan(&id, &rid, &changed, &orphan); err != nil {
			return err
		}
		if orphan {
			m.OrphanLinks = append(m.OrphanLinks, link{LegacyID: id, RoomID: rid, Existing: true, Issue: "Прежнее помещение отсутствует"})
		}
		links[id] = rid
		m.changedSource[id] = changed
		return nil
	}); err != nil {
		return err
	}
	if opt.seed {
		if err := m.prepareSeed(links); err != nil {
			return err
		}
	}
	m.match(geometry, links, opt.create || m.CreateSite != nil)
	if opt.seed {
		if err := m.checkSeed(); err != nil {
			return err
		}
		if err := m.seedTeaching(ctx, f); err != nil {
			return err
		}
	}
	return m.checkTypes(ctx, f)
}

func (m *manifest) write(ctx context.Context, p, f pgx.Tx) error {
	if s := m.CreateSite; s != nil {
		if _, err := f.Exec(ctx, "INSERT INTO sites(id,name,address,floors) VALUES($1,$2,'',$3)", s.ID, s.Name, s.Floors); err != nil {
			return err
		}
	}
	for i := range m.Links {
		l := &m.Links[i]
		details := l.Create
		if l.Update != nil {
			details = l.Update
		}
		if details != nil {
			if err := f.QueryRow(ctx, "INSERT INTO room_versions(room_id,details,archived) VALUES($1,$2,false) RETURNING revision", l.RoomID, details).Scan(&l.Revision); err != nil {
				return err
			}
		}
		if l.Existing || l.RoomID == "" {
			continue
		}
		if _, err := p.Exec(ctx, "INSERT INTO room_links(legacy_id,room_id,source) VALUES($1,$2,$3)", l.LegacyID, l.RoomID, m.Sources[i].Raw); err != nil {
			return err
		}
	}
	for _, a := range m.Assets {
		if !a.Changed {
			continue
		}
		tag, err := p.Exec(ctx, "UPDATE inventories SET room_id=NULLIF($1,''),room_mapping_issue=NULLIF($2,'') WHERE id=$3 AND room_id IS NULL", a.Target, a.Reason, a.ID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return fmt.Errorf("asset %d changed", a.ID)
		}
	}
	return nil
}
