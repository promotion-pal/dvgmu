// Package salaria serves personal payroll documents and analytics behind the gateway.
package salaria

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/salaria/internal/auth"
	pb "fesmu/contract/fesmu/salaria/v1"
	rpc "fesmu/contract/fesmu/salaria/v1/salariav1connect"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mc "fesmu/contract/mdm/service/serviceconnect"
	_ "github.com/jackc/pgx/v5/stdlib"
	"google.golang.org/protobuf/proto"
)

type userLookup func(context.Context, *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error)

type Module struct {
	db      *sql.DB
	writer  *sql.DB
	resolve assignmentResolver
	lookup  userLookup
}

func New(dsn, importDSN, mdmURL, payrollToken, internalToken string) *Module {
	if dsn == "" || mdmURL == "" || internalToken == "" {
		return nil
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil
	}
	db.SetMaxOpenConns(8)
	client := mc.NewUserServiceClient(&http.Client{Timeout: 3 * time.Second}, mdmURL)
	m := &Module{db: db, lookup: func(ctx context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
		req.Header().Set("X-Internal-Service-Token", internalToken)
		return client.UserFetchByUUID(ctx, req)
	}}
	if importDSN != "" && len(payrollToken) >= 32 {
		if writer, err := sql.Open("pgx", importDSN); err == nil {
			writer.SetMaxOpenConns(2)
			m.writer = writer
			m.resolve = mdmResolver(mdmURL, payrollToken)
		}
	}
	return m
}

func (m *Module) Ready(ctx context.Context) error {
	if m.db == nil || m.writer == nil {
		return errors.New("missing database connection")
	}
	if err := m.db.PingContext(ctx); err != nil {
		return err
	}
	return m.writer.PingContext(ctx)
}

func (m *Module) Mount(mux *http.ServeMux, opts ...connect.HandlerOption) []string {
	if m == nil {
		return nil
	}
	// Include the base64 overhead of Connect JSON as well as binary requests.
	path, h := rpc.NewSalariaServiceHandler(m, append(opts, connect.WithReadMaxBytes(24<<20))...)
	mux.Handle(path, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		h.ServeHTTP(w, r)
	}))
	return []string{rpc.SalariaServiceName}
}

var denied = errors.New("access denied")
var unavailable = errors.New("service unavailable")

type request struct {
	ctx            context.Context
	tx             *sql.Tx
	actor          string
	monitor, audit bool
	lookup         userLookup
}

func (r request) activeIdentity(id string) ([]en.UserRole, string, error) {
	if r.lookup == nil {
		return nil, "", unavailable
	}
	response, err := r.lookup(r.ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: id}))
	if connect.CodeOf(err) == connect.CodeNotFound {
		return nil, "", denied
	}
	if err != nil || response == nil || response.Msg == nil {
		return nil, "", unavailable
	}
	user := response.Msg.GetUser()
	if user.GetUuid() != id || user.GetStatus() != en.UserStatus_USER_STATUS_ACTIVE {
		return nil, "", denied
	}
	name := strings.Join(strings.Fields(strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")), " ")
	if name == "" {
		name = id
	}
	return user.GetRoles(), name, nil
}

func (r request) activeRoles(id string) ([]en.UserRole, error) {
	roles, _, err := r.activeIdentity(id)
	return roles, err
}

func (r request) requireAdmin(id string) error {
	roles, err := r.activeRoles(id)
	if err != nil {
		return err
	}
	if !slices.Contains(roles, en.UserRole_USER_ROLE_ADMIN) {
		return denied
	}
	return nil
}

type exchangeMode uint8

const (
	readExchange exchangeMode = iota
	previewWorkbook
	publishWorkbook
)

func serve[T any](ctx context.Context, m *Module, read func(request, *T) error) (*connect.Response[T], error) {
	return serveStaff(ctx, m, readExchange, read)
}

func serveStaff[T any](ctx context.Context, m *Module, mode exchangeMode, read func(request, *T) error) (*connect.Response[T], error) {
	u, ok := auth.UserFromContext(ctx)
	if !ok || u == nil || !slices.Contains(u.Roles, auth.RoleStaff) {
		return nil, connect.NewError(connect.CodePermissionDenied, denied)
	}
	return transaction(ctx, m, u.UUID, false, mode, func(r request, out *T) error {
		roles, err := r.activeRoles(r.actor)
		if err != nil {
			return err
		}
		if !slices.Contains(roles, en.UserRole_USER_ROLE_EMPLOYEE) {
			return denied
		}
		err = r.tx.QueryRowContext(r.ctx, `SELECT EXISTS(SELECT 1 FROM effective_grants WHERE actor=p.id AND permission='monitor'),
 EXISTS(SELECT 1 FROM effective_grants WHERE actor=p.id AND permission='audit') FROM profiles p WHERE p.id=$1`, r.actor).Scan(&r.monitor, &r.audit)
		if err == sql.ErrNoRows {
			return denied
		}
		if err != nil {
			return err
		}
		return read(r, out)
	})
}

// A failed audit insert or commit must never return financial data.
// No provider payloads, SQL errors or names are sent to technical logs.
func transact[T any](ctx context.Context, m *Module, actor string, changeAccess bool, run func(request, *T) error) (*connect.Response[T], error) {
	return transaction(ctx, m, actor, changeAccess, readExchange, run)
}

func transaction[T any](ctx context.Context, m *Module, actor string, changeAccess bool, mode exchangeMode, run func(request, *T) error) (*connect.Response[T], error) {
	failure := connect.NewError(connect.CodeUnavailable, unavailable)
	db, timeout, exchangeQuery := m.db, 10*time.Second, "SELECT pg_advisory_xact_lock_shared($1)"
	if mode != readExchange {
		db, timeout = m.writer, 90*time.Second
	}
	if mode == publishWorkbook {
		exchangeQuery = "SELECT pg_advisory_xact_lock($1)"
	}
	if db == nil {
		return nil, failure
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return nil, failure
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, exchangeQuery, exchangeLock); err != nil {
		return nil, failure
	}
	lock := "SELECT pg_advisory_xact_lock_shared($1)"
	if changeAccess {
		lock = "SELECT pg_advisory_xact_lock($1)"
	}
	if _, err = tx.ExecContext(ctx, lock, payrollAccessLock); err != nil {
		return nil, failure
	}
	r := request{ctx: ctx, tx: tx, actor: actor, lookup: m.lookup}
	out := new(T)
	err = run(r, out)
	switch err {
	case denied:
		return nil, connect.NewError(connect.CodePermissionDenied, denied)
	case sql.ErrNoRows:
		return nil, connect.NewError(connect.CodeNotFound, errors.New("document unavailable"))
	case nil:
	default:
		if rpcError, ok := err.(*connect.Error); ok {
			return nil, rpcError
		}
		return nil, failure
	}
	if tx.Commit() != nil {
		return nil, failure
	}
	return connect.NewResponse(out), nil
}

func (r request) rows(query string, each func(*sql.Rows) error, args ...any) error {
	rows, err := r.tx.QueryContext(r.ctx, query, append([]any{r.actor}, args...)...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := each(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (m *Module) Overview(ctx context.Context, _ *connect.Request[pb.Empty]) (*connect.Response[pb.OverviewResponse], error) {
	return serve(ctx, m, func(r request, out *pb.OverviewResponse) error {
		out.CanAudit = r.audit
		out.CanMonitor = r.monitor
		if m.writer != nil {
			if err := r.tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT FROM effective_grants WHERE actor=$1 AND permission='payslip_import')", r.actor).Scan(&out.CanImport); err != nil {
				return err
			}
		}
		var err error
		out.CanAnswerQuestions, err = r.canAnswerQuestions()
		if err != nil {
			return err
		}
		err = r.rows(`SELECT period,bool_or(active) FROM (
 SELECT period,active FROM current_documents WHERE owner=$1 UNION ALL SELECT period,false FROM statuses WHERE owner=$1
 ) d GROUP BY period ORDER BY period DESC`, func(rows *sql.Rows) error {
			var period string
			var active bool
			if err := rows.Scan(&period, &active); err != nil {
				return err
			}
			out.Periods = append(out.Periods, period)
			if active && out.Latest == "" {
				out.Latest = period
			}
			return nil
		})
		if err != nil {
			return err
		}
		return r.rows(`SELECT period,doc,version FROM current_documents WHERE owner=$1 AND corrected AND active ORDER BY exchange_seq DESC`, func(rows *sql.Rows) error {
			n := new(pb.Notice)
			out.Notices = append(out.Notices, n)
			return rows.Scan(&n.Period, &n.Id, &n.Version)
		})
	})
}

func (m *Module) Month(ctx context.Context, in *connect.Request[pb.MonthRequest]) (*connect.Response[pb.MonthResponse], error) {
	p := in.Msg.Period
	if !validPeriod(p) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid period"))
	}
	return serve(ctx, m, func(r request, out *pb.MonthResponse) error {
		err := r.rows(`SELECT document,pdf IS NOT NULL,corrected FROM current_documents WHERE owner=$1 AND period=$2 ORDER BY doc`, func(rows *sql.Rows) error {
			var wire []byte
			var available, corrected bool
			if err := rows.Scan(&wire, &available, &corrected); err != nil {
				return err
			}
			d := new(pb.Document)
			out.Documents = append(out.Documents, d)
			if err := proto.Unmarshal(wire, d); err != nil {
				return err
			}
			d.HasPdf = available
			d.Corrected = corrected
			return nil
		}, p)
		if err != nil {
			return err
		}
		if in.Msg.Id != "" && !slices.ContainsFunc(out.Documents, func(d *pb.Document) bool { return d.Id == in.Msg.Id }) {
			return sql.ErrNoRows
		}
		err = r.rows(`SELECT u.name,kind,expected,job FROM statuses JOIN units u ON unit=u.id WHERE owner=$1 AND period=$2 AND kind<>'ok' ORDER BY unit,person,assignment`, func(rows *sql.Rows) error {
			s := new(pb.Status)
			out.Statuses = append(out.Statuses, s)
			return rows.Scan(&s.Unit, &s.Kind, &s.Expected, &s.Job)
		}, p)
		if err != nil {
			return err
		}
		_, err = r.tx.ExecContext(ctx, `INSERT INTO audit(actor,owner,unit,action,doc,version,period)
 SELECT owner,owner,unit,'view',doc,version,period FROM current_documents WHERE owner=$1 AND period=$2 AND active`, r.actor, p)
		return err
	})
}

func (m *Module) Download(ctx context.Context, in *connect.Request[pb.DownloadRequest]) (*connect.Response[pb.DownloadResponse], error) {
	d := in.Msg
	return serve(ctx, m, func(r request, out *pb.DownloadResponse) error {
		var unit string
		err := r.tx.QueryRowContext(r.ctx, `SELECT unit,pdf FROM current_documents WHERE owner=$1 AND period=$2 AND doc=$3 AND version=$4 AND active AND octet_length(pdf)>0`, r.actor, d.Period, d.Id, d.Version).Scan(&unit, &out.Pdf)
		if err != nil {
			return err
		}
		_, err = r.tx.ExecContext(r.ctx, `INSERT INTO audit(actor,owner,unit,action,doc,version,period) VALUES ($1,$1,$2,'download',$3,$4,$5)`, r.actor, unit, d.Id, d.Version, d.Period)
		return err
	})
}
