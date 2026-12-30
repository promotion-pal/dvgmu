package salaria

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"
)

func (r request) managementScopes(admin bool) ([]string, error) {
	return r.actorScopes(r.actor, admin, true)
}

func (r request) actorScopes(actor string, admin, review bool) ([]string, error) {
	rows, err := r.tx.QueryContext(r.ctx, `SELECT 'analytics' AS scope FROM payroll_access_managers WHERE actor=$1 AND $2
 UNION SELECT scope FROM protected_access_managers WHERE actor=$1 AND $2
 UNION SELECT scope FROM protected_access_reviewers WHERE actor=$1 AND $3 ORDER BY scope`, actor, admin, review)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var scopes []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		scopes = append(scopes, s)
	}
	return scopes, rows.Err()
}

func (r request) scopeRevision(admin bool, scope string) (int64, error) {
	scopes, err := r.managementScopes(admin)
	if err != nil {
		return 0, err
	}
	if !slices.Contains(scopes, scope) {
		return 0, denied
	}
	var revision int64
	err = r.tx.QueryRowContext(r.ctx, "SELECT revision FROM protected_access_scopes WHERE scope=$1", scope).Scan(&revision)
	return revision, err
}

func (r request) protectedGroups(scope string) ([]*pb.ProtectedGroup, error) {
	rows, err := r.tx.QueryContext(r.ctx, `SELECT g.id::text,g.name,g.individual,g.reason,g.expires_at,
 (SELECT json_agg(actor ORDER BY actor) FROM protected_access_members WHERE group_id=g.id),
 (SELECT json_agg(json_build_object('permission',permission,'unit_id',coalesce(unit,'')) ORDER BY permission,unit)
    FROM protected_access_rights WHERE group_id=g.id)
 FROM protected_access_groups g WHERE scope=$1
 UNION ALL
 SELECT 'legacy:'||actor||':'||permission||':'||coalesce(unit,''),'Личное назначение',true,'',NULL,
 json_build_array(actor),json_build_array(json_build_object('permission',permission,'unit_id',coalesce(unit,'')))
 FROM (
 SELECT actor,permission,unit FROM grants WHERE permission=$1
 UNION ALL
 SELECT actor, (ARRAY['university_summary','unit_summary','unit_detail'])[permission],unit
 FROM payroll_analytics_grants WHERE $1='analytics') legacy
 WHERE unit IS NULL OR unit IN (SELECT id FROM units WHERE NOT example_only)
 ORDER BY 2,1`, scope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var groups []*pb.ProtectedGroup
	for rows.Next() {
		var members, rights []byte
		var until sql.NullTime
		g := new(pb.ProtectedGroup)
		if err := rows.Scan(&g.Id, &g.Name, &g.Individual, &g.Reason, &until, &members, &rights); err != nil {
			return nil, err
		}
		g.ExpiresAt = stamp(until)
		if err := json.Unmarshal(members, &g.Members); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(rights, &g.Rights); err != nil {
			return nil, err
		}
		groups = append(groups, g)
	}
	return groups, rows.Err()
}

func (m *Module) ProtectedAccessFetch(ctx context.Context, in *connect.Request[pb.ProtectedScope]) (*connect.Response[pb.ProtectedAccess], error) {
	return servePayroll(ctx, m, false, func(r request, admin bool, out *pb.ProtectedAccess) error {
		scope := in.Msg.Scope
		rev, err := r.scopeRevision(admin, scope)
		if err != nil {
			return err
		}
		out.ActorId, out.Revision = r.actor, rev
		writable, err := r.actorScopes(r.actor, admin, false)
		if err != nil {
			return err
		}
		out.ReviewOnly = !slices.Contains(writable, scope)
		if out.Units, err = r.payrollUnits(); err != nil {
			return err
		}
		if out.Groups, err = r.protectedGroups(scope); err != nil {
			return err
		}
		rows, err := r.tx.QueryContext(ctx, "SELECT id,name FROM profiles ORDER BY name,id")
		if err != nil {
			return err
		}
		for rows.Next() {
			p := new(pb.PayrollProfileAccess)
			if err := rows.Scan(&p.ProfileId, &p.Name); err != nil {
				rows.Close()
				return err
			}
			out.Profiles = append(out.Profiles, p)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		err = r.rows(`SELECT id,author,created_at,change FROM protected_access_proposals
 WHERE scope=$2 AND approved IS NULL AND $1::uuid IS NOT NULL ORDER BY created_at`, func(rows *sql.Rows) error {
			p := &pb.ProtectedProposal{Change: new(pb.ProtectedChange)}
			var created time.Time
			var data []byte
			if err := rows.Scan(&p.Id, &p.Author, &created, &data); err != nil {
				return err
			}
			p.CreatedAt = created.UTC().Format(time.RFC3339)
			if err := protojson.Unmarshal(data, p.Change); err != nil {
				return err
			}
			out.Pending = append(out.Pending, p)
			return nil
		}, scope)
		if err != nil {
			return err
		}
		return r.rows(`SELECT actor,recorded,action,group_name,reason FROM protected_access_events
 WHERE scope=$2 AND $1::uuid IS NOT NULL ORDER BY seq DESC LIMIT 100`, func(rows *sql.Rows) error {
			e := new(pb.ProtectedEvent)
			var at time.Time
			if err := rows.Scan(&e.Actor, &at, &e.Action, &e.GroupName, &e.Reason); err != nil {
				return err
			}
			e.Recorded = at.UTC().Format(time.RFC3339)
			out.History = append(out.History, e)
			return nil
		}, scope)
	})
}

func staleAccess() error {
	return connect.NewError(connect.CodeAborted, errors.New("права изменились, обновите данные"))
}

func (r request) validateGroup(scope string, g *pb.ProtectedGroup) error {
	g.Name = strings.TrimSpace(g.Name)
	if g.Name == "" || len([]rune(g.Name)) > 120 || g.Individual && len(g.Members) != 1 {
		return invalidPayrollRequest("проверьте название и участников")
	}
	if g.ExpiresAt != "" {
		until, err := time.Parse(time.RFC3339, g.ExpiresAt)
		if err != nil || !until.After(time.Now()) {
			return invalidPayrollRequest("срок должен быть в будущем")
		}
		g.ExpiresAt = until.UTC().Format(time.RFC3339)
	}
	units, err := r.payrollUnits()
	if err != nil {
		return err
	}
	known := map[string]bool{}
	for _, u := range units {
		known[u.Id] = true
	}
	seen := map[accessRight]bool{}
	for _, v := range g.Rights {
		if v == nil {
			return invalidPayrollRequest("пустое назначение")
		}
		key := accessRight{v.Permission, v.UnitId}
		valid := v.Permission == scope && scope != "analytics" && known[v.UnitId]
		if scope == "analytics" {
			valid = v.Permission == "university_summary" && v.UnitId == "" || (v.Permission == "unit_summary" || v.Permission == "unit_detail") && known[v.UnitId]
		}
		if !valid || seen[key] {
			return invalidPayrollRequest("проверьте права и подразделения")
		}
		seen[key] = true
	}
	for _, member := range g.Members {
		id, err := uuid.Parse(member)
		if err != nil || id.String() != member {
			return invalidPayrollRequest("некорректный профиль")
		}
	}
	var count int
	if err := r.tx.QueryRowContext(r.ctx, "SELECT count(*) FROM profiles WHERE id=ANY($1::uuid[])", g.Members).Scan(&count); err != nil {
		return err
	}
	if count != len(g.Members) {
		return invalidPayrollRequest("проверьте список участников")
	}
	return nil
}

type accessRight struct{ permission, unit string }

// The group grants every member every right. Compare both dimensions and the
// expiration independently so a shorter term cannot mask a new permission.
func expands(a, b *pb.ProtectedGroup) bool {
	if a == nil {
		return true
	}
	if a.ExpiresAt != "" {
		end, _ := time.Parse(time.RFC3339, a.ExpiresAt)
		next, _ := time.Parse(time.RFC3339, b.ExpiresAt)
		if b.ExpiresAt == "" || next.After(end) {
			return true
		}
	}
	for _, id := range b.Members {
		if !slices.Contains(a.Members, id) {
			return true
		}
	}
	existing := map[accessRight]bool{}
	for _, v := range a.Rights {
		existing[accessRight{v.Permission, v.UnitId}] = true
	}
	for _, v := range b.Rights {
		if !existing[accessRight{v.Permission, v.UnitId}] {
			return true
		}
	}
	return false
}

func gainsAccess(old, next *pb.ProtectedGroup, actor string) bool {
	if !slices.Contains(next.Members, actor) {
		return false
	}
	if old == nil || !slices.Contains(old.Members, actor) {
		return true
	}
	return expands(old, &pb.ProtectedGroup{Rights: next.Rights, ExpiresAt: next.ExpiresAt})
}

func (r request) checkChange(c *pb.ProtectedChange, rev int64) (*pb.ProtectedGroup, bool, error) {
	if c.ExpectedRevision == nil || *c.ExpectedRevision != rev {
		return nil, false, staleAccess()
	}
	g := c.Group
	c.Reason = strings.TrimSpace(c.Reason)
	if g == nil || c.Reason == "" || len([]rune(c.Reason)) > 500 {
		return nil, false, invalidPayrollRequest("укажите основание")
	}
	g.Reason = c.Reason
	groups, err := r.protectedGroups(c.Scope)
	if err != nil {
		return nil, false, err
	}
	var old *pb.ProtectedGroup
	for _, candidate := range groups {
		if candidate.Id == g.Id {
			old = candidate
		}
	}
	if g.Id != "" && old == nil {
		return nil, false, staleAccess()
	}
	if len(g.Members) == 0 || len(g.Rights) == 0 {
		if old == nil {
			return nil, false, invalidPayrollRequest("выберите участников и права")
		}
		c.Group = &pb.ProtectedGroup{Id: old.Id, Name: old.Name, Individual: old.Individual, Reason: c.Reason}
		return old, false, nil
	}
	if strings.HasPrefix(g.Id, "legacy:") || old != nil && old.Individual != g.Individual {
		return nil, false, denied
	}
	if err := r.validateGroup(c.Scope, g); err != nil {
		return nil, false, err
	}
	for _, candidate := range groups {
		if !g.Individual && !candidate.Individual && candidate.Id != g.Id && strings.EqualFold(candidate.Name, g.Name) {
			return nil, false, invalidPayrollRequest("название уже используется")
		}
	}
	increase := expands(old, g)
	if increase {
		if gainsAccess(old, g, r.actor) {
			return nil, false, denied
		}
		if old != nil && expands(g, old) {
			return nil, false, invalidPayrollRequest("сначала отдельно отзовите лишние полномочия")
		}
	}
	return old, increase, nil
}

func (r request) recordChange(action, proposal string, c *pb.ProtectedChange, old *pb.ProtectedGroup) error {
	before, err := json.Marshal(old)
	if err != nil {
		return err
	}
	after, err := json.Marshal(c.Group)
	if err != nil {
		return err
	}
	_, err = r.tx.ExecContext(r.ctx, `INSERT INTO protected_access_events(scope,actor,action,proposal,reason,group_name,before_group,after_group)
 VALUES($1,$2,$3,NULLIF($4,'')::uuid,$5,$6,$7,$8)`, c.Scope, r.actor, action, proposal, c.Reason, c.Group.Name, before, after)
	return err
}

func (r request) applyChange(c *pb.ProtectedChange, old *pb.ProtectedGroup) error {
	g := c.Group
	if strings.HasPrefix(g.Id, "legacy:") {
		actor, v := old.Members[0], old.Rights[0]
		if c.Scope == "analytics" {
			before, err := r.payrollGrants(actor, false)
			if err != nil {
				return err
			}
			perms := map[string]pb.PayrollPermission{"university_summary": universitySummary, "unit_summary": unitSummary, "unit_detail": unitDetail}
			after := slices.DeleteFunc(slices.Clone(before), func(p payrollGrant) bool { return p.Permission == perms[v.Permission] && p.Unit == v.UnitId })
			return r.revokePayrollGrants(&pb.PayrollProfileAccess{ProfileId: actor}, before, after)
		}
		if _, err := r.tx.ExecContext(r.ctx, "DELETE FROM grants WHERE actor=$1 AND permission=$2 AND unit=$3", actor, v.Permission, v.UnitId); err != nil {
			return err
		}
	} else {
		if old != nil {
			if _, err := r.tx.ExecContext(r.ctx, "DELETE FROM protected_access_groups WHERE id=$1 AND scope=$2", old.Id, c.Scope); err != nil {
				return err
			}
		}
		if len(g.Members) > 0 {
			if g.Id == "" {
				g.Id = uuid.NewString()
			}
			if _, err := r.tx.ExecContext(r.ctx, `INSERT INTO protected_access_groups(id,scope,name,individual,reason,expires_at)
 VALUES ($1,$2,$3,$4,$5,NULLIF($6,'')::timestamptz)`, g.Id, c.Scope, g.Name, g.Individual, c.Reason, g.ExpiresAt); err != nil {
				return err
			}
			if _, err := r.tx.ExecContext(r.ctx, `INSERT INTO protected_access_members(group_id,actor) SELECT $1,unnest($2::uuid[])`, g.Id, g.Members); err != nil {
				return err
			}
			rights, err := json.Marshal(g.Rights)
			if err != nil {
				return err
			}
			if _, err := r.tx.ExecContext(r.ctx, `INSERT INTO protected_access_rights(group_id,permission,unit)
 SELECT $1,permission,nullif(unit_id,'') FROM jsonb_to_recordset($2::jsonb) AS p(permission text,unit_id text)`, g.Id, rights); err != nil {
				return err
			}
		}
	}
	_, err := r.tx.ExecContext(r.ctx, "UPDATE protected_access_scopes SET revision=revision+1 WHERE scope=$1", c.Scope)
	return err
}

func (m *Module) ProtectedAccessSave(ctx context.Context, in *connect.Request[pb.ProtectedChange]) (*connect.Response[pb.ProtectedResult], error) {
	return servePayroll(ctx, m, true, func(r request, admin bool, out *pb.ProtectedResult) error {
		c := in.Msg
		writable, err := r.actorScopes(r.actor, admin, false)
		if err != nil {
			return err
		}
		if !slices.Contains(writable, c.Scope) {
			return denied
		}
		rev, err := r.scopeRevision(admin, c.Scope)
		if err != nil {
			return err
		}
		old, increase, err := r.checkChange(c, rev)
		if err != nil {
			return err
		}
		if increase {
			data, err := protojson.Marshal(c)
			if err != nil {
				return err
			}
			var id string
			err = r.tx.QueryRowContext(ctx, `INSERT INTO protected_access_proposals(scope,revision,author,change)
 VALUES($1,$2,$3,$4) RETURNING id`, c.Scope, rev, r.actor, data).Scan(&id)
			if err != nil {
				return err
			}
			out.Pending = true
			return r.recordChange("proposed", id, c, old)
		}
		if err := r.applyChange(c, old); err != nil {
			return err
		}
		action := "updated"
		if len(c.Group.Members) == 0 {
			action = "revoked"
		}
		return r.recordChange(action, "", c, old)
	})
}

func (m *Module) ProtectedAccessDecide(ctx context.Context, in *connect.Request[pb.ProtectedDecision]) (*connect.Response[pb.ProtectedResult], error) {
	return servePayroll(ctx, m, true, func(r request, admin bool, out *pb.ProtectedResult) error {
		d := in.Msg
		rev, err := r.scopeRevision(admin, d.Scope)
		if err != nil {
			return err
		}
		if _, err := uuid.Parse(d.Id); err != nil {
			return invalidPayrollRequest("проверьте номер заявки")
		}
		var data []byte
		var author string
		err = r.tx.QueryRowContext(ctx, `SELECT change,author FROM protected_access_proposals
 WHERE id=$1 AND scope=$2 AND approved IS NULL FOR UPDATE`, d.Id, d.Scope).Scan(&data, &author)
		if errors.Is(err, sql.ErrNoRows) {
			return staleAccess()
		}
		if err != nil {
			return err
		}
		c := new(pb.ProtectedChange)
		if err := protojson.Unmarshal(data, c); err != nil {
			return err
		}
		if c.Scope != d.Scope || c.Group == nil {
			return denied
		}
		action := "rejected"
		var old *pb.ProtectedGroup
		if d.Approve {
			if author == r.actor {
				return denied
			}
			if err := r.requireAdmin(author); err != nil {
				return err
			}
			scopes, err := r.actorScopes(author, true, false)
			if err != nil {
				return err
			}
			if !slices.Contains(scopes, d.Scope) {
				return denied
			}
			var increase bool
			old, increase, err = r.checkChange(c, rev)
			if err != nil {
				return err
			}
			if !increase || gainsAccess(old, c.Group, author) {
				return staleAccess()
			}
			if err := r.applyChange(c, old); err != nil {
				return err
			}
			action = "approved"
		}
		if _, err := r.tx.ExecContext(ctx, "UPDATE protected_access_proposals SET decided_by=$1, approved=$2 WHERE id=$3", r.actor, d.Approve, d.Id); err != nil {
			return err
		}
		return r.recordChange(action, d.Id, c, old)
	})
}
