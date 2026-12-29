package salaria

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

func (m *Module) PayrollAnalyticsFetch(ctx context.Context, in *connect.Request[pb.PayrollAnalyticsRequest]) (*connect.Response[pb.PayrollAnalyticsResponse], error) {
	return servePayroll(ctx, m, false, func(r request, _ bool, out *pb.PayrollAnalyticsResponse) error {
		p := in.Msg
		if err := r.requirePayrollSummary(p.UnitId); err != nil {
			return err
		}
		if !validPeriod(p.Period) || p.EndMonth > 12 || (p.Roster && p.Person != "") {
			return invalidPayrollRequest("invalid payroll analytics request")
		}
		if p.UnitId != "" {
			allowed, err := r.hasPayrollGrant(unitDetail, p.UnitId)
			if err != nil {
				return err
			}
			out.CanDetail = allowed
		}
		if (p.Roster || p.Person != "") && !out.CanDetail {
			return denied
		}
		units, err := r.payrollSummaryScopes(p.UnitId, false)
		if err != nil {
			return err
		}
		var scope *pb.PayrollUnit
		if p.UnitId != "" {
			scope = units[0]
		}
		month, _ := strconv.Atoi(p.Period[5:])
		end := max(month, int(p.EndMonth))
		if p.Annual {
			end = 12
		}
		periods := make([]string, 0, end)
		for i := 1; i <= end; i++ {
			period := fmt.Sprintf("%s-%02d", p.Period[:4], i)
			periods = append(periods, period)
			out.Series = append(out.Series, &pb.PayrollSummaryResponse{Period: period, Unit: scope})
		}
		if err := r.summarizePayrollMonths(periods, p.UnitId, out.Series...); err != nil {
			return err
		}
		comparisonPeriod, comparisonMonths := p.Period, []string{p.Period}
		if p.Annual {
			comparisonPeriod, comparisonMonths = p.Period[:4], nil
			for _, summary := range out.Series {
				if summary.Add != nil {
					comparisonMonths = append(comparisonMonths, summary.Period)
				}
			}
			out.AnnualSummary = &pb.PayrollSummaryResponse{Period: comparisonPeriod, Unit: scope}
			if err := r.summarizePayrollMonths(comparisonMonths, p.UnitId, out.AnnualSummary); err != nil {
				return err
			}
		}
		if scope == nil {
			selected := out.Series[month-1]
			if p.Annual {
				selected = out.AnnualSummary
			}
			if err := r.payrollCategories(comparisonMonths, selected, out); err != nil {
				return err
			}
			for _, unit := range units {
				summary := &pb.PayrollSummaryResponse{Period: comparisonPeriod, Unit: unit}
				if err := r.summarizePayrollMonths(comparisonMonths, unit.Id, summary); err != nil {
					return err
				}
				out.Comparison = append(out.Comparison, summary)
			}
		}
		if scope != nil && p.Person == "" {
			university, err := r.hasPayrollGrant(universitySummary, "")
			if err != nil {
				return err
			}
			if university {
				if err := r.payrollSectors(p, comparisonMonths, out); err != nil {
					return err
				}
			}
		}
		if p.Roster || p.Person != "" {
			return r.payrollPeople(out, p, comparisonMonths)
		}
		return nil
	})
}

func (r request) payrollPeople(out *pb.PayrollAnalyticsResponse, p *pb.PayrollAnalyticsRequest, months []string) error {
	action := "payroll_roster"
	if p.Person != "" {
		action = "payroll_person"
	}
	// The rows returned here are exactly the revisions recorded in the audit.
	// transact holds the exchange and access locks through the commit.
	err := r.rows(`WITH seen AS (
 INSERT INTO audit(actor,owner,unit,action,doc,version,period)
 SELECT $1,d.owner,d.unit,$5,d.doc,d.version,d.period
 FROM current_documents d
 WHERE d.period=ANY($2::text[]) AND d.unit=$3 AND ($4='' OR d.person=$4) AND d.active
 RETURNING doc,version
 )
 SELECT d.person,d.document,d.corrected FROM seen JOIN current_documents d USING (doc,version)
 ORDER BY d.person,d.period DESC,d.doc`, func(rows *sql.Rows) error {
		var person string
		var wire []byte
		var corrected bool
		if err := rows.Scan(&person, &wire, &corrected); err != nil {
			return err
		}
		var doc pb.Document
		if err := proto.Unmarshal(wire, &doc); err != nil {
			return err
		}
		slip := doc.Slip
		if slip == nil {
			return errors.New("active payroll document has no payslip")
		}
		item := &pb.PayrollAnalyticsDocument{
			Period: doc.Period, Id: doc.Id, Version: doc.Version, Person: person, Name: slip.Employee, Job: doc.Job,
			Corrected: corrected, Add: slip.Add, Take: slip.Take, Due: slip.Due, Payout: slip.Payout,
			PaidInFull: slip.GetPaid() > 0 && slip.Due != nil && slip.GetDue() == 0 && slip.GetBalanceDue() == 0,
		}
		if p.Person != "" {
			item.Items = slip.Earnings
		}
		out.Documents = append(out.Documents, item)
		return nil
	}, months, p.UnitId, p.Person, action)
	if err != nil {
		return err
	}
	if p.Person != "" && len(out.Documents) == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r request) payrollCategories(months []string, selected *pb.PayrollSummaryResponse, out *pb.PayrollAnalyticsResponse) error {
	rows, err := r.tx.QueryContext(r.ctx, `SELECT coalesce(c.category,'unclassified'),d.person,d.document
 FROM current_documents d LEFT JOIN payroll_assignment_categories c USING (unit,period,person,assignment,owner)
 WHERE d.active AND d.period=ANY($1::text[]) ORDER BY d.doc`, months)
	if err != nil {
		return err
	}
	defer rows.Close()
	groups := make(map[string]*payrollTotals)
	accumulate := func(code, person string, slip *pb.Payslip) error {
		if groups[code] == nil {
			groups[code] = &payrollTotals{people: make(map[string]struct{})}
		}
		return groups[code].addSlip(person, slip)
	}
	for rows.Next() {
		var code, person string
		var wire []byte
		if err := rows.Scan(&code, &person, &wire); err != nil {
			return err
		}
		var doc pb.Document
		if err := proto.Unmarshal(wire, &doc); err != nil {
			return err
		}
		if doc.Slip == nil {
			return errors.New("active payroll document has no payslip")
		}
		if err := accumulate(code, person, doc.Slip); err != nil {
			return err
		}
		if code == "pps" || code == "research" {
			if err := accumulate("npr", person, doc.Slip); err != nil {
				return err
			}
		}
	}
	if err := rows.Err(); err != nil || len(groups) == 0 {
		return err
	}
	for _, code := range []string{"npr", "pps", "research", "aup", "support", "technical", "other", "unclassified"} {
		summary := &pb.PayrollSummaryResponse{Period: selected.Period}
		if group := groups[code]; group != nil {
			group.fill(summary, selected.Coverage != pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE)
		} else if code == "other" || code == "unclassified" {
			continue
		} else if selected.Coverage == pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE {
			summary.Employees, summary.Add, summary.Take, summary.Due = proto.Int64(0), proto.Int64(0), proto.Int64(0), proto.Int64(0)
			summary.Coverage = selected.Coverage
		}
		out.Categories = append(out.Categories, &pb.PayrollCategorySummary{Code: code, Summary: summary})
	}
	return nil
}
