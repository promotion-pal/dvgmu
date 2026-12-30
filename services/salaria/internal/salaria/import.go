package salaria

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

type appointment struct{ Person, Assignment, Unit, Owner string }
type importIdentity struct{ number, organization, employee, department, job string }
type importSlot struct {
	appointment
	Period string
}
type existingSlip struct {
	id      string
	version uint32
	active  bool
	wire    []byte
}
type importPlan struct {
	employeeID int64
	item       *pb.ImportPayslipItem
	slot       importSlot
	event      Event
}

// Resolve official expected IDs and current IDs together. Never create a
// second document to sidestep a withdrawal, a conflict or a verified PDF.
func (r request) currentImports(periods []string) (map[importSlot][]existingSlip, error) {
	current := map[importSlot][]existingSlip{}
	err := r.rows(`WITH candidates AS (
 SELECT person,assignment,unit,period,doc FROM expected_payroll_documents WHERE period=ANY($2::text[])
 UNION SELECT person,assignment,unit,period,doc FROM current_documents WHERE period=ANY($2::text[])
 )
 SELECT c.person,c.assignment,c.unit,m.owner,c.period,c.doc,coalesce(d.version,0),
 d.doc IS NULL OR (d.active AND d.owner=m.owner AND d.unit=c.unit AND d.assignment=c.assignment
 AND d.person=c.person AND d.period=c.period AND d.pdf IS NULL),d.document
 FROM candidates c JOIN mappings m USING(person,assignment,unit)
 JOIN `+r.staffGrants()+` g ON g.unit=c.unit AND g.actor=$1 AND g.permission='payslip_import'
 LEFT JOIN current_documents d ON d.doc=c.doc`, func(rows *sql.Rows) error {
		var k importSlot
		var d existingSlip
		if err := rows.Scan(&k.Person, &k.Assignment, &k.Unit, &k.Owner, &k.Period, &d.id, &d.version, &d.active, &d.wire); err != nil {
			return err
		}
		current[k] = append(current[k], d)
		return nil
	}, periods)
	return current, err
}

func (r request) planImports(items []*pb.ImportPayslipItem, resolve assignmentResolver) ([]importPlan, error) {
	directory, err := r.importDirectory(items, resolve)
	if err != nil {
		return nil, err
	}
	periods := map[string]bool{}
	var months []string
	var plans []importPlan
	first := map[importSlot]*pb.ImportPayslipItem{}
	for _, item := range items {
		if item.Problem != "" {
			continue
		}
		d := item.Document
		s := d.Slip
		choices := directory[importIdentity{s.EmployeeNumber, normalized(s.Organization), normalized(s.Employee), normalized(d.Department), normalized(d.Job)}]
		var eligible []resolvedAppointment
		for _, c := range choices {
			if (c.first == "" || c.first <= d.Period) && (c.last == "" || c.last >= d.Period) {
				eligible = append(eligible, c)
			}
		}
		if len(choices) > 0 && len(eligible) == 0 {
			item.Problem = "Назначение MDM не действует в этом расчётном месяце"
			continue
		}
		choices = eligible
		if len(choices) != 1 || choices[0].Owner == "" {
			item.Problem = "Нет однозначного назначения в MDM. Проверьте табельный номер, ФИО, организацию, подразделение и должность"
			continue
		}
		slot := importSlot{choices[0].appointment, d.Period}
		if prior := first[slot]; prior != nil {
			plans = append(plans, importPlan{slot: slot, item: item, employeeID: choices[0].employeeID})
			if proto.Equal(prior.Document, d) {
				item.Status = "duplicate"
			} else {
				prior.Problem = "Разные листки одного назначения за месяц"
				item.Problem = prior.Problem
			}
			continue
		}
		first[slot] = item
		plans = append(plans, importPlan{slot: slot, item: item, employeeID: choices[0].employeeID})
		if !periods[d.Period] {
			months = append(months, d.Period)
			periods[d.Period] = true
		}
	}
	if len(plans) == 0 {
		return nil, nil
	}
	current, err := r.currentImports(months)
	if err != nil {
		return nil, err
	}
	sources := map[string]*pb.ImportPayslipItem{}
	events := map[string]*pb.ImportPayslipItem{}
	var keys []string
	for i := range plans {
		plan := &plans[i]
		item, k := plan.item, plan.slot
		if item.Problem != "" || item.Status == "duplicate" {
			continue
		}
		d := item.Document
		existing := current[k]
		switch {
		case len(existing) > 1 || len(existing) == 1 && !existing[0].active:
			item.Problem = "Требуется сверка версии, отзыва или проверенного PDF"
			continue
		case len(existing) == 0:
			identity, _ := json.Marshal(k)
			digest := sha256.Sum256(identity)
			d.Id = fmt.Sprintf("XL-%x", digest[:10])
			d.Version = 1
		default:
			last := existing[0]
			d.Id, d.Version = last.id, last.version+1
			if last.version != 0 {
				previous := new(pb.Document)
				if err := proto.Unmarshal(last.wire, previous); err != nil {
					return nil, err
				}
				if previous.GetSlip().GetUpdated() == d.GetSlip().GetUpdated() && proto.Equal(slipContent(previous, false), slipContent(d, false)) {
					d.Version = last.version
					item.Status = "duplicate"
					continue
				}
				if previous.SourceVersion == 0 && d.SourceVersion != 0 {
					// Establish a versioned baseline only against the exact
					// already published content, never against a correction.
					baseline := slipContent(d, false)
					baseline.SourceId, baseline.SourceVersion = "", 0
					baseline.Slip.Formed = previous.Slip.GetFormed()
					if !proto.Equal(slipContent(previous, false), baseline) {
						item.Problem = "Сначала передайте текущий листок без изменения сумм с идентификатором AJ и версией AK"
						continue
					}
				} else if d.SourceVersion == 0 || d.SourceId != previous.SourceId || d.SourceVersion <= previous.SourceVersion {
					item.Problem = "Для исправления нужен тот же идентификатор AJ и более новая версия AK. Действующий листок сохранён"
					continue
				}
			}
		}
		if d.SourceId != "" {
			if other := sources[d.SourceId]; other != nil {
				other.Problem = "Один идентификатор источника у разных документов"
				other.Status = "error"
				item.Problem = other.Problem
				continue
			}
			sources[d.SourceId] = item
		}
		wire, err := proto.MarshalOptions{Deterministic: true}.Marshal(slipContent(d, false))
		if err != nil {
			return nil, err
		}
		key := fmt.Sprintf("xlsx-%x", sha256.Sum256(wire))
		plan.event = Event{Key: key, Kind: "publish", Approved: true, Person: k.Person, Assignment: k.Assignment, Unit: k.Unit, Document: d}
		if !validate(plan.event) {
			item.Problem = "Некорректные данные листка"
			continue
		}
		item.Status = "new"
		if d.Version > 1 {
			item.Status = "revision"
		}
		keys = append(keys, key)
		events[key] = item
	}
	if len(sources) > 0 {
		ids := make([]string, 0, len(sources))
		for id := range sources {
			ids = append(ids, id)
		}
		rows, err := r.tx.QueryContext(r.ctx, "SELECT source_id,doc FROM xlsx_sources WHERE source_id=ANY($1::text[])", ids)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var id, doc string
			if err = rows.Scan(&id, &doc); err != nil {
				return nil, err
			}
			if item := sources[id]; item.Document.Id != doc {
				item.Status = "error"
				item.Problem = "Идентификатор источника уже связан с другим листком"
			}
		}
		if err = rows.Err(); err != nil {
			return nil, err
		}
	}
	// Replaying an older spreadsheet must not revert a subsequent correction.
	if len(keys) > 0 {
		rows, err := r.tx.QueryContext(r.ctx, "SELECT event FROM exchange WHERE event=ANY($1::text[])", keys)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var key string
			if err := rows.Scan(&key); err != nil {
				return nil, err
			}
			events[key].Status = "duplicate"
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return plans, nil
}

func (m *Module) ImportPayslips(ctx context.Context, in *connect.Request[pb.ImportPayslipsRequest]) (*connect.Response[pb.ImportPayslipsResponse], error) {
	if m.writer == nil {
		return nil, connect.NewError(connect.CodePermissionDenied, denied)
	}
	mode := previewWorkbook
	if in.Msg.Confirmation != "" {
		mode = publishWorkbook
	}
	// Commit a sanitized refusal record even when the RPC itself must fail.
	var refusal error
	response, err := serveStaff(ctx, m, mode, func(r request, out *pb.ImportPayslipsResponse) error {
		var allowed bool
		if err := r.tx.QueryRowContext(r.ctx, "SELECT EXISTS(SELECT FROM "+r.staffGrants()+" g WHERE actor=$1 AND permission='payslip_import')", r.actor).Scan(&allowed); err != nil {
			return err
		}
		if !allowed {
			return denied
		}
		batch := fmt.Sprintf("%x", sha256.Sum256(in.Msg.Workbook))[:16]
		items, err := parsePayslips(in.Msg.Workbook)
		if err != nil {
			refusal = connect.NewError(connect.CodeInvalidArgument, badWorkbook)
			return r.logImport(batch, []*pb.ImportPayslipItem{{Status: "error", Problem: "Не удалось разобрать XLSX"}}, nil, false)
		}
		out.Items = items
		plans, err := r.planImports(items, m.resolve)
		if errors.Is(err, unavailable) {
			refusal = connect.NewError(connect.CodeUnavailable, unavailable)
			for _, item := range items {
				if item.Problem == "" {
					item.Status = "error"
					item.Problem = "Кадровые назначения MDM временно недоступны"
				}
			}
			return r.logImport(batch, items, nil, false)
		}
		if err != nil {
			return err
		}
		digest := sha256.New()
		digest.Write(in.Msg.Workbook)
		encoder := json.NewEncoder(digest)
		if err = encoder.Encode(r.actor); err != nil {
			return err
		}
		var ready []importPlan
		for _, p := range plans {
			if p.item.Status != "new" && p.item.Status != "revision" {
				continue
			}
			ready = append(ready, p)
			if err = encoder.Encode(p.employeeID); err != nil {
				return err
			}
			if err = encoder.Encode(p.slot); err != nil {
				return err
			}
			if err = encoder.Encode(p.event); err != nil {
				return err
			}
		}
		if len(ready) > 0 {
			out.Confirmation = fmt.Sprintf("%x", digest.Sum(nil))
		}
		if in.Msg.Confirmation == "" {
			return r.logImport(batch, items, plans, false)
		}
		if in.Msg.Confirmation != out.Confirmation {
			refusal = connect.NewError(connect.CodeFailedPrecondition, errors.New("preview changed"))
			for _, item := range items {
				if item.Problem == "" {
					item.Status = "error"
					item.Problem = "План публикации изменился. Нужна повторная проверка"
				}
			}
			return r.logImport(batch, items, plans, false)
		}
		scope := map[string]bool{}
		for _, p := range ready {
			scope[p.slot.Unit] = true
			if doc := p.item.Document; doc.SourceId != "" {
				if _, err := r.tx.ExecContext(r.ctx, "INSERT INTO xlsx_sources(source_id,doc) VALUES($1,$2) ON CONFLICT(source_id) DO NOTHING", doc.SourceId, doc.Id); err != nil {
					return err
				}
			}
			if err := r.bindAppointment(p); err != nil {
				return err
			}
			data, err := json.Marshal(p.event)
			if err != nil {
				return err
			}
			status, err := applyLocked(r.ctx, r.tx, p.event, sha256.Sum256(data))
			if err != nil {
				return err
			}
			if status != "published" && status != "corrected" {
				return unavailable
			}
			d := p.item.Document
			_, err = r.tx.ExecContext(r.ctx, `INSERT INTO audit(actor,owner,unit,action,doc,version,period)
 VALUES($1,$2,$3,'payslip_import',$4,$5,$6)`, r.actor, p.slot.Owner, p.slot.Unit, d.Id, d.Version, d.Period)
			if err != nil {
				return err
			}
			p.item.Status = status
		}
		out.Confirmation = ""
		out.Committed = true
		if err := r.logImport(batch, items, plans, true); err != nil {
			return err
		}
		// Expiring grants are evaluated at statement time. Roll back the entire
		// publication if any unit expired while processing a large batch.
		units := make([]string, 0, len(scope))
		for unit := range scope {
			units = append(units, unit)
		}
		if err := r.tx.QueryRowContext(r.ctx, "SELECT count(DISTINCT unit)=$3 FROM "+r.staffGrants()+" g WHERE actor=$1 AND permission='payslip_import' AND unit=ANY($2::text[])", r.actor, units, len(units)).Scan(&allowed); err != nil {
			return err
		}
		if !allowed {
			return denied
		}
		return nil
	})
	if err == nil && refusal != nil {
		return nil, refusal
	}
	return response, err
}
