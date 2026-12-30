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
	"dvgmu/salaria/internal/auth"
	pb "fesmu/contract/fesmu/salaria/v1"
	en "fesmu/contract/mdm/enum"
	"github.com/google/uuid"
)

const (
	universitySummary = pb.PayrollPermission_PAYROLL_PERMISSION_UNIVERSITY_SUMMARY
	unitSummary       = pb.PayrollPermission_PAYROLL_PERMISSION_UNIT_SUMMARY
	unitDetail        = pb.PayrollPermission_PAYROLL_PERMISSION_UNIT_DETAIL
	payrollAccessLock = 705163
)

func ensureAdminProfile(ctx context.Context, m *Module, id string) error {
	if m.writer == nil {
		return unavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	r := request{ctx: ctx, lookup: m.lookup}
	roles, name, err := r.activeIdentity(id)
	if err != nil {
		return err
	}
	if !slices.Contains(roles, en.UserRole_USER_ROLE_ADMIN) {
		return denied
	}
	if _, err := m.writer.ExecContext(ctx, "INSERT INTO profiles(id,name) VALUES($1,$2) ON CONFLICT DO NOTHING", id, name); err != nil {
		return unavailable
	}
	return nil
}

// Hold the access lock through response assembly. A request using an old
// session after a committed revocation must still read the new permissions.
func servePayroll[T any](ctx context.Context, m *Module, change bool, run func(request, bool, *T) error) (*connect.Response[T], error) {
	return serveVerified(ctx, m, change, readExchange, run)
}

func serveVerified[T any](ctx context.Context, m *Module, change bool, mode exchangeMode, run func(request, bool, *T) error) (*connect.Response[T], error) {
	u, ok := auth.UserFromContext(ctx)
	if !ok || u == nil {
		return nil, connect.NewError(connect.CodePermissionDenied, denied)
	}
	admin := slices.Contains(u.Roles, auth.RoleAdmin)
	actor, err := uuid.Parse(u.UUID)
	if err != nil || actor == uuid.Nil || (!admin && !slices.Contains(u.Roles, auth.RoleStaff)) {
		return nil, connect.NewError(connect.CodePermissionDenied, denied)
	}
	if admin {
		if err := ensureAdminProfile(ctx, m, actor.String()); err != nil {
			if err == denied {
				return nil, connect.NewError(connect.CodePermissionDenied, denied)
			}
			return nil, connect.NewError(connect.CodeUnavailable, unavailable)
		}
	}
	return transaction(ctx, m, actor.String(), change, mode, func(r request, out *T) error {
		roles, err := r.activeRoles(r.actor)
		if err != nil {
			return err
		}
		admin = admin && slices.Contains(roles, en.UserRole_USER_ROLE_ADMIN)
		if !admin && !(slices.Contains(u.Roles, auth.RoleStaff) && slices.Contains(roles, en.UserRole_USER_ROLE_EMPLOYEE)) {
			return denied
		}
		var profileExists bool
		if err := r.tx.QueryRowContext(r.ctx, "SELECT EXISTS(SELECT 1 FROM profiles WHERE id=$1)", r.actor).Scan(&profileExists); err != nil {
			return err
		}
		if !profileExists {
			return denied
		}
		r.admin = admin
		return run(r, admin, out)
	})
}

// These relations are scoped to the verified caller ($1). Never persist
// role-derived rights: removing ADMIN must take effect on the next request.
func (r request) staffGrants() string {
	if !r.admin {
		return "effective_grants"
	}
	return `(SELECT $1::uuid AS actor, p.permission, u.id AS unit FROM units u
 CROSS JOIN (VALUES ('monitor'),('audit'),('payslip_question'),('payslip_import')) p(permission)
 WHERE NOT u.example_only)`
}

func (r request) analyticsGrants() string {
	if !r.admin {
		return "effective_payroll_analytics_grants"
	}
	return `(SELECT $1::uuid AS actor, 1::smallint AS permission, NULL::text AS unit
 UNION ALL SELECT $1::uuid, p.permission, u.id FROM units u
 CROSS JOIN (VALUES (2::smallint),(3::smallint)) p(permission))`
}

func (r request) hasPayrollGrant(permission pb.PayrollPermission, unit string) (bool, error) {
	var allowed bool
	err := r.tx.QueryRowContext(r.ctx, `SELECT EXISTS(SELECT 1 FROM `+r.analyticsGrants()+` g
 WHERE actor=$1 AND permission=$2 AND unit IS NOT DISTINCT FROM NULLIF($3,''))`, r.actor, permission, unit).Scan(&allowed)
	return allowed, err
}

func (r request) payrollUnits() ([]*pb.PayrollUnit, error) {
	rows, err := r.tx.QueryContext(r.ctx, "SELECT id,name FROM units WHERE NOT example_only ORDER BY name,id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var units []*pb.PayrollUnit
	for rows.Next() {
		unit := new(pb.PayrollUnit)
		if err := rows.Scan(&unit.Id, &unit.Name); err != nil {
			return nil, err
		}
		units = append(units, unit)
	}
	return units, rows.Err()
}

type payrollGrant struct {
	Permission pb.PayrollPermission `json:"permission"`
	Unit       string               `json:"unitId,omitempty"`
}

func (g payrollGrant) message() *pb.PayrollGrant {
	return &pb.PayrollGrant{Permission: g.Permission, UnitId: g.Unit}
}

func (r request) payrollGrants(actor string, effective bool) ([]payrollGrant, error) {
	source := "payroll_analytics_grants"
	if effective {
		source = r.analyticsGrants()
	}
	rows, err := r.tx.QueryContext(r.ctx, `SELECT permission,coalesce(unit,'') FROM `+source+` g
 WHERE actor=$1 AND (unit IS NULL OR unit IN (SELECT id FROM units WHERE NOT example_only))
 ORDER BY permission,unit COLLATE "C"`, actor)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	grants := make([]payrollGrant, 0)
	for rows.Next() {
		var grant payrollGrant
		if err := rows.Scan(&grant.Permission, &grant.Unit); err != nil {
			return nil, err
		}
		grants = append(grants, grant)
	}
	return grants, rows.Err()
}

func (m *Module) PayrollAccessFetch(ctx context.Context, _ *connect.Request[pb.Empty]) (*connect.Response[pb.PayrollAccessResponse], error) {
	return servePayroll(ctx, m, false, func(r request, admin bool, out *pb.PayrollAccessResponse) error {
		scopes, err := r.managementScopes(admin)
		if err != nil {
			return err
		}
		out.CanManage = len(scopes) > 0
		out.ManagementScopes = scopes
		grants, err := r.payrollGrants(r.actor, true)
		if err != nil {
			return err
		}
		allowedUnits := make(map[string]bool)
		for _, grant := range grants {
			out.Grants = append(out.Grants, grant.message())
			allowedUnits[grant.Unit] = true
		}
		if len(grants) == 0 {
			return nil
		}
		units, err := r.payrollUnits()
		if err != nil {
			return err
		}
		for _, unit := range units {
			if allowedUnits[unit.Id] {
				out.Units = append(out.Units, unit)
			}
		}
		return nil
	})
}

func (m *Module) PayrollPermissionsFetch(ctx context.Context, _ *connect.Request[pb.Empty]) (*connect.Response[pb.PayrollPermissionsResponse], error) {
	return servePayroll(ctx, m, false, func(r request, admin bool, out *pb.PayrollPermissionsResponse) error {
		if !admin {
			return denied
		}
		var err error
		out.Units, err = r.payrollUnits()
		if err != nil {
			return err
		}
		var current *pb.PayrollProfileAccess
		return r.rows(`SELECT p.id,p.name,coalesce(c.seq,0),g.permission,coalesce(g.unit,'')
 FROM profiles p
 LEFT JOIN LATERAL (SELECT seq FROM payroll_access_changes WHERE subject=p.id ORDER BY seq DESC LIMIT 1) c ON true
 LEFT JOIN payroll_analytics_grants g ON g.actor=p.id
   AND (g.unit IS NULL OR g.unit IN (SELECT id FROM units WHERE NOT example_only))
 WHERE p.id<>$1 ORDER BY p.name,p.id,g.permission,g.unit`, func(rows *sql.Rows) error {
			var profile pb.PayrollProfileAccess
			var permission sql.NullInt32
			var unit string
			if err := rows.Scan(&profile.ProfileId, &profile.Name, &profile.Revision, &permission, &unit); err != nil {
				return err
			}
			if current == nil || profile.ProfileId != current.ProfileId {
				current = &profile
				out.Profiles = append(out.Profiles, current)
			}
			if permission.Valid {
				current.Grants = append(current.Grants, &pb.PayrollGrant{Permission: pb.PayrollPermission(permission.Int32), UnitId: unit})
			}
			return nil
		})
	})
}

func invalidPayrollRequest(message string) error {
	return connect.NewError(connect.CodeInvalidArgument, errors.New(message))
}

func validatePayrollGrants(grants []*pb.PayrollGrant, units []*pb.PayrollUnit) ([]payrollGrant, error) {
	knownUnits := make(map[string]bool, len(units))
	for _, unit := range units {
		knownUnits[unit.Id] = true
	}
	if len(grants) > 1+2*len(units) {
		return nil, invalidPayrollRequest("too many payroll grants")
	}
	requested := make([]payrollGrant, 0, len(grants))
	seen := make(map[payrollGrant]bool, len(grants))
	for _, value := range grants {
		grant := payrollGrant{value.GetPermission(), value.GetUnitId()}
		switch grant.Permission {
		case universitySummary:
			if grant.Unit != "" {
				return nil, invalidPayrollRequest("university grant cannot specify a unit")
			}
		case unitSummary, unitDetail:
			if !knownUnits[grant.Unit] {
				return nil, invalidPayrollRequest("unknown payroll unit")
			}
		default:
			return nil, invalidPayrollRequest("unknown payroll permission")
		}
		if seen[grant] {
			return nil, invalidPayrollRequest("duplicate payroll grant")
		}
		seen[grant] = true
		requested = append(requested, grant)
	}
	slices.SortFunc(requested, func(a, b payrollGrant) int {
		if a.Permission != b.Permission {
			return int(a.Permission - b.Permission)
		}
		return strings.Compare(a.Unit, b.Unit)
	})
	return requested, nil
}

func (r request) revokePayrollGrants(out *pb.PayrollProfileAccess, before, after []payrollGrant) error {
	// Legacy clients may revoke individual grants, never create or renew them.
	for _, grant := range after {
		if !slices.Contains(before, grant) {
			return denied
		}
	}
	for _, grant := range before {
		if slices.Contains(after, grant) {
			continue
		}
		if _, err := r.tx.ExecContext(r.ctx, `DELETE FROM payroll_analytics_grants
 WHERE actor=$1 AND permission=$2 AND unit IS NOT DISTINCT FROM NULLIF($3,'')`, out.ProfileId, grant.Permission, grant.Unit); err != nil {
			return err
		}
	}
	updated, err := r.tx.ExecContext(r.ctx, `UPDATE protected_access_scopes SET revision=revision+1 WHERE scope='analytics'`)
	if err != nil {
		return err
	}
	if n, err := updated.RowsAffected(); err != nil || n != 1 {
		return unavailable
	}
	previous, err := json.Marshal(before)
	if err != nil {
		return err
	}
	next, err := json.Marshal(after)
	if err != nil {
		return err
	}
	return r.tx.QueryRowContext(r.ctx, `INSERT INTO payroll_access_changes(actor,subject,before_grants,after_grants)
 VALUES ($1,$2,$3,$4) RETURNING seq`, r.actor, out.ProfileId, previous, next).Scan(&out.Revision)
}

func (m *Module) PayrollPermissionsSet(ctx context.Context, in *connect.Request[pb.PayrollPermissionsSetRequest]) (*connect.Response[pb.PayrollProfileAccess], error) {
	return servePayroll(ctx, m, true, func(r request, admin bool, out *pb.PayrollProfileAccess) error {
		if !admin {
			return denied
		}
		subject, err := uuid.Parse(in.Msg.ProfileId)
		if err != nil || subject == uuid.Nil || in.Msg.ExpectedRevision == nil || *in.Msg.ExpectedRevision < 0 {
			return invalidPayrollRequest("profile and expected revision are required")
		}
		out.ProfileId = subject.String()
		if out.ProfileId == r.actor {
			return denied
		}
		err = r.tx.QueryRowContext(r.ctx, `SELECT name,coalesce(
 (SELECT seq FROM payroll_access_changes WHERE subject=p.id ORDER BY seq DESC LIMIT 1),0)
 FROM profiles p WHERE id=$1`, out.ProfileId).Scan(&out.Name, &out.Revision)
		if err == sql.ErrNoRows {
			return connect.NewError(connect.CodeNotFound, errors.New("profile unavailable"))
		}
		if err != nil {
			return err
		}
		if *in.Msg.ExpectedRevision != out.Revision {
			return connect.NewError(connect.CodeAborted, errors.New("payroll grants changed; reload profile"))
		}
		units, err := r.payrollUnits()
		if err != nil {
			return err
		}
		after, err := validatePayrollGrants(in.Msg.Grants, units)
		if err != nil {
			return err
		}
		before, err := r.payrollGrants(out.ProfileId, false)
		if err != nil {
			return err
		}
		if !slices.Equal(before, after) {
			if err := r.revokePayrollGrants(out, before, after); err != nil {
				return err
			}
			if _, err := r.tx.ExecContext(r.ctx, `INSERT INTO protected_access_events(scope,actor,action,reason,group_name,before_group,after_group)
 SELECT 'analytics',actor,'revoked','Отзыв через PayrollPermissionsSet','Личное назначение',
 jsonb_build_object('actor',subject,'rights',before_grants),jsonb_build_object('actor',subject,'rights',after_grants)
 FROM payroll_access_changes WHERE seq=$1`, out.Revision); err != nil {
				return err
			}
		}
		for _, grant := range after {
			out.Grants = append(out.Grants, grant.message())
		}
		return nil
	})
}
