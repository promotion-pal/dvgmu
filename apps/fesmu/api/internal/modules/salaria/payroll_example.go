package salaria

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

type exampleDocument struct {
	ID      string
	Ver     uint32
	Person  string
	Name    string
	Job     string
	Revoked bool
	Updated bool
	Add     *int64
	Take    *int64
	Due     *int64
	Items   []*pb.Row
}

type exampleMonth struct {
	waiting bool
	docs    map[string][]exampleDocument
}

func (m *Module) PayrollExampleFetch(ctx context.Context, in *connect.Request[pb.PayrollExampleRequest]) (*connect.Response[pb.PayrollExampleResponse], error) {
	return servePayroll(ctx, m, false, func(r request, _ bool, out *pb.PayrollExampleResponse) error {
		p := in.Msg
		permission := universitySummary
		if p.UnitId != "" {
			permission = unitSummary
		}
		allowed, err := r.hasPayrollGrant(permission, p.UnitId)
		if err != nil {
			return err
		}
		if !allowed {
			return denied
		}
		if !validPeriod(p.Period) || p.Period[:4] != "2026" {
			return invalidPayrollRequest("invalid example period")
		}
		switch p.Scenario {
		case "regular", "updated", "revoked", "missing", "zero", "waiting":
		default:
			return invalidPayrollRequest("invalid example scenario")
		}
		month, _ := strconv.Atoi(p.Period[5:])
		end := max(month, int(p.EndMonth))
		if end > 12 {
			return invalidPayrollRequest("invalid example range")
		}
		if p.UnitId != "" {
			out.CanDetail, err = r.hasPayrollGrant(unitDetail, p.UnitId)
			if err != nil {
				return err
			}
		}
		if (p.Roster || p.Person != "") && !out.CanDetail {
			return denied
		}
		months, err := r.exampleMonths(p.Scenario, p.UnitId, end)
		if err != nil {
			return err
		}
		units, err := r.payrollSummaryScopes(p.UnitId, true)
		if err != nil {
			return err
		}
		var scope *pb.PayrollUnit
		if p.UnitId != "" {
			scope = units[0]
		}
		for i, data := range months {
			summary, err := exampleSummary(i+1, scope, data)
			if err != nil {
				return err
			}
			out.Series = append(out.Series, summary)
		}
		selected := months[month-1]
		if p.UnitId == "" {
			for _, unit := range units {
				summary, err := exampleSummary(month, unit, selected)
				if err != nil {
					return err
				}
				out.Comparison = append(out.Comparison, summary)
			}
		}
		if p.Roster || p.Person != "" {
			return r.examplePeople(out, p, selected.docs[p.UnitId])
		}
		return nil
	})
}

func (r request) exampleMonths(scenario, unit string, end int) ([]exampleMonth, error) {
	rows, err := r.tx.QueryContext(r.ctx, `SELECT m.period,m.waiting,d.unit,d.document
 FROM payroll_example_months m
 LEFT JOIN payroll_example_documents d ON d.scenario=m.scenario AND d.period=m.period AND ($3='' OR d.unit=$3)
 WHERE m.scenario=$1 AND m.period BETWEEN '2026-01' AND $2
 ORDER BY m.period,d.unit,d.doc`, scenario, fmt.Sprintf("2026-%02d", end), unit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]exampleMonth, end)
	for rows.Next() {
		var period string
		var waiting bool
		var unit sql.NullString
		var wire []byte
		if err := rows.Scan(&period, &waiting, &unit, &wire); err != nil {
			return nil, err
		}
		month, err := strconv.Atoi(period[5:])
		if err != nil || month < 1 || month > end {
			return nil, unavailable
		}
		entry := &result[month-1]
		entry.waiting = waiting
		if entry.docs == nil {
			entry.docs = make(map[string][]exampleDocument)
		}
		if unit.Valid {
			var doc exampleDocument
			if err := json.Unmarshal(wire, &doc); err != nil {
				return nil, err
			}
			entry.docs[unit.String] = append(entry.docs[unit.String], doc)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, month := range result {
		if month.docs == nil {
			return nil, unavailable
		}
	}
	return result, nil
}

func (r request) payrollSummaryScopes(unit string, includeExample bool) ([]*pb.PayrollUnit, error) {
	var units []*pb.PayrollUnit
	err := r.rows(`SELECT u.id,u.name FROM units u
 JOIN effective_payroll_analytics_grants g ON g.actor=$1 AND g.unit=u.id AND g.permission=$3
 WHERE ($2='' OR u.id=$2) AND ($4 OR NOT u.example_only) ORDER BY u.id`, func(rows *sql.Rows) error {
		u := new(pb.PayrollUnit)
		if err := rows.Scan(&u.Id, &u.Name); err != nil {
			return err
		}
		units = append(units, u)
		return nil
	}, unit, unitSummary, includeExample)
	if err == nil && unit != "" && len(units) != 1 {
		return nil, denied
	}
	return units, err
}

func exampleSummary(month int, unit *pb.PayrollUnit, data exampleMonth) (*pb.PayrollSummaryResponse, error) {
	out := &pb.PayrollSummaryResponse{Period: fmt.Sprintf("2026-%02d", month), Unit: unit}
	if data.waiting {
		out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_WAITING
		return out, nil
	}
	people := make(map[string]struct{})
	var add, take, due payrollAmount
	var updated, revoked bool
	for unitID, documents := range data.docs {
		if unit != nil && unit.Id != unitID {
			continue
		}
		for _, doc := range documents {
			if doc.Revoked {
				revoked = true
				continue
			}
			updated = updated || doc.Updated
			people[doc.Person] = struct{}{}
			for _, field := range []struct {
				total  *payrollAmount
				amount *int64
			}{{&add, doc.Add}, {&take, doc.Take}, {&due, doc.Due}} {
				if err := field.total.accumulate(field.amount); err != nil {
					return nil, err
				}
			}
		}
	}
	count := int64(len(people))
	out.Employees = proto.Int64(count)
	out.PartialAdd, out.PartialTake, out.PartialDue = revoked || add.unknown, revoked || take.unknown, revoked || due.unknown
	out.HasRevoked, out.HasCorrections = revoked, updated
	out.Add, out.Take, out.Due = add.value(), take.value(), due.value()
	out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE
	switch {
	case out.PartialAdd || out.PartialTake || out.PartialDue:
		out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_PARTIAL
	case count == 0:
		out.Add, out.Take, out.Due = proto.Int64(0), proto.Int64(0), proto.Int64(0)
	}
	if count > 0 && !out.PartialAdd {
		out.AverageAdd = proto.Int64(roundedMean(add.sum, count))
	}
	switch {
	case month == 11 && (updated || revoked):
		out.UpdatedAt = "2026-12-03T14:20:00+10:00"
	case month == 11:
		out.UpdatedAt = "2026-12-02T10:15:00+10:00"
	case month == 10:
		out.UpdatedAt = "2026-11-09T10:15:00+10:00"
	default:
		out.UpdatedAt = fmt.Sprintf("2026-%02d-08T10:15:00+10:00", month+1)
	}
	return out, nil
}

func (r request) examplePeople(out *pb.PayrollExampleResponse, request *pb.PayrollExampleRequest, docs []exampleDocument) error {
	action := "payroll_roster"
	if request.Person != "" {
		action = "payroll_person"
	}
	active := false
	for _, doc := range docs {
		if request.Person != "" && request.Person != doc.Person {
			continue
		}
		// Revoked rows carry no money or breakdown; retain them for partial totals.
		if doc.Revoked {
			out.Documents = append(out.Documents, &pb.PayrollExampleDocument{
				Id: doc.ID, Version: doc.Ver, Person: doc.Person, Revoked: true,
			})
			continue
		}
		active = true
		if _, err := r.tx.ExecContext(r.ctx, `INSERT INTO payroll_example_audit(actor,unit,period,scenario,doc,version,action)
 VALUES ($1,$2,$3,$4,$5,$6,$7)`, r.actor, request.UnitId, request.Period, request.Scenario, doc.ID, doc.Ver, action); err != nil {
			return err
		}
		result := &pb.PayrollExampleDocument{
			Id: doc.ID, Version: doc.Ver, Person: doc.Person, Name: doc.Name, Job: doc.Job,
			Updated: doc.Updated, Add: doc.Add, Take: doc.Take, Due: doc.Due,
		}
		if request.Person != "" {
			result.Items = doc.Items
		}
		out.Documents = append(out.Documents, result)
	}
	if request.Person != "" && !active {
		return sql.ErrNoRows
	}
	return nil
}
