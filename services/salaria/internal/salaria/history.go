package salaria

import (
	"context"
	"database/sql"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
)

func stamp(t sql.NullTime) string {
	if !t.Valid {
		return ""
	}
	return t.Time.UTC().Format(time.RFC3339)
}

const pageSize = 50

func (m *Module) Monitor(ctx context.Context, in *connect.Request[pb.LogRequest]) (*connect.Response[pb.MonitorResponse], error) {
	return serve(ctx, m, func(r request, out *pb.MonitorResponse) error {
		if !r.monitor {
			return denied
		}
		err := r.rows(`SELECT u.name,
 max(recorded) FILTER(WHERE result IN ('published','corrected','revoked','ok','pending','awaiting')),
 greatest((SELECT max(x.recorded) FROM xlsx_log x WHERE x.unit=u.id AND x.status='error'),max(recorded) FILTER(WHERE result IN ('unmatched','ambiguous','conflict','delayed','invalid','invalid_period','pdf_mismatch','pdf_missing','key_reused')))
 FROM `+r.staffGrants()+` g JOIN units u ON u.id=g.unit LEFT JOIN exchange e ON e.unit=u.id
 WHERE g.actor=$1 AND permission='monitor' GROUP BY u.id ORDER BY u.id`, func(rows *sql.Rows) error {
			s := new(pb.UnitState)
			var success, failure sql.NullTime
			if err := rows.Scan(&s.Unit, &success, &failure); err != nil {
				return err
			}
			s.Success = stamp(success)
			s.Failure = stamp(failure)
			out.Units = append(out.Units, s)
			return nil
		})
		if err != nil {
			return err
		}
		var last int64
		return r.rows(`SELECT seq,recorded,u.name,period,doc,version,coalesce(p.name,''),result,event,expected
 FROM exchange e JOIN `+r.staffGrants()+` g ON e.unit=g.unit JOIN units u ON u.id=e.unit LEFT JOIN profiles p ON owner=p.id
 WHERE g.actor=$1 AND g.permission='monitor' AND ($2::bigint=0 OR seq<$2) ORDER BY seq DESC LIMIT $3`, func(rows *sql.Rows) error {
			if len(out.Events) == pageSize {
				out.Next = last
				return nil
			}
			e := new(pb.Exchange)
			var at sql.NullTime
			if err := rows.Scan(&last, &at, &e.Unit, &e.Period, &e.Id, &e.Version, &e.Owner, &e.Result, &e.Event, &e.Expected); err != nil {
				return err
			}
			e.Time = stamp(at)
			out.Events = append(out.Events, e)
			return nil
		}, in.Msg.Before, pageSize+1)
	})
}

func (m *Module) Audit(ctx context.Context, in *connect.Request[pb.LogRequest]) (*connect.Response[pb.AuditResponse], error) {
	return serve(ctx, m, func(r request, out *pb.AuditResponse) error {
		if !r.audit {
			return denied
		}
		var last int64
		return r.rows(`SELECT e.seq,e.recorded,a.name,e.owner_name,e.action,e.period,e.doc,e.version,u.name
 FROM (
   SELECT e.seq,e.recorded,e.actor,p.name AS owner_name,e.action,e.period,e.doc,e.version,e.unit
   FROM audit e JOIN profiles p ON e.owner=p.id
   UNION ALL
   SELECT e.seq,e.recorded,e.actor,d.document->>'name',e.action,e.period,e.doc,e.version,e.unit
   FROM payroll_example_audit e JOIN payroll_example_documents d USING (scenario,period,unit,doc)
 ) e JOIN `+r.staffGrants()+` g ON e.unit=g.unit JOIN units u ON u.id=e.unit JOIN profiles a ON e.actor=a.id
 WHERE g.actor=$1 AND g.permission='audit' AND ($2::bigint=0 OR e.seq<$2) ORDER BY e.seq DESC LIMIT $3`, func(rows *sql.Rows) error {
			if len(out.Entries) == pageSize {
				out.Next = last
				return nil
			}
			e := new(pb.AuditRow)
			var at sql.NullTime
			if err := rows.Scan(&last, &at, &e.Actor, &e.Owner, &e.Action, &e.Period, &e.Id, &e.Version, &e.Unit); err != nil {
				return err
			}
			e.Time = stamp(at)
			out.Entries = append(out.Entries, e)
			return nil
		}, in.Msg.Before, pageSize+1)
	})
}
