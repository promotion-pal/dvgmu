package salaria

import (
	"context"
	"database/sql"
	"errors"
	"math"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

func (m *Module) PayrollSummaryFetch(ctx context.Context, in *connect.Request[pb.PayrollSummaryRequest]) (*connect.Response[pb.PayrollSummaryResponse], error) {
	return servePayroll(ctx, m, false, func(r request, _ bool, out *pb.PayrollSummaryResponse) error {
		period, unit := in.Msg.Period, in.Msg.UnitId
		if err := r.requirePayrollSummary(unit); err != nil {
			return err
		}
		if !validPeriod(period) {
			return invalidPayrollRequest("invalid period")
		}
		out.Period = period
		if unit != "" {
			units, err := r.payrollSummaryScopes(unit, false)
			if err != nil {
				return err
			}
			out.Unit = units[0]
		}
		return r.summarizePayrollMonths([]string{period}, unit, out)
	})
}

func (r request) requirePayrollSummary(unit string) error {
	permission := universitySummary
	if unit != "" {
		permission = unitSummary
	}
	allowed, err := r.hasPayrollGrant(permission, unit)
	if err != nil {
		return err
	}
	if !allowed {
		return denied
	}
	return nil
}

type payrollAmount struct {
	sum     int64
	unknown bool
	present bool
}

func (a *payrollAmount) accumulate(amount *int64) error {
	if amount == nil {
		a.unknown = true
		return nil
	}
	value := *amount
	if (value > 0 && a.sum > math.MaxInt64-value) || (value < 0 && a.sum < math.MinInt64-value) {
		return errors.New("payroll total exceeds int64")
	}
	a.sum += value
	a.present = true
	return nil
}

func (a payrollAmount) value() *int64 {
	if !a.present {
		return nil
	}
	return proto.Int64(a.sum)
}

type payrollSummary struct {
	out                *pb.PayrollSummaryResponse
	totals             payrollTotals
	confirmed, missing bool
}

// A series has one summary per month. Annual totals share one accumulator so
// people with multiple payslips are counted only once.
func (r request) summarizePayrollMonths(months []string, unit string, summaries ...*pb.PayrollSummaryResponse) error {
	if len(months) == 0 {
		summaries[0].Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_NO_DATA
		return nil
	}
	groups := make([]payrollSummary, len(summaries))
	for i, out := range summaries {
		groups[i] = payrollSummary{out: out, confirmed: true, totals: payrollTotals{people: make(map[string]struct{})}}
	}
	byMonth := make(map[string]*payrollSummary, len(months))
	for i, period := range months {
		if len(groups) == 1 {
			byMonth[period] = &groups[0]
		} else {
			byMonth[period] = &groups[i]
		}
	}
	if err := r.payrollCoverage(months, unit, byMonth); err != nil {
		return err
	}
	rows, err := r.tx.QueryContext(r.ctx, `SELECT period,person,document FROM current_documents
 WHERE period=ANY($1::text[]) AND ($2='' OR unit=$2) AND active ORDER BY doc`, months, unit)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var period, person string
		var wire []byte
		if err := rows.Scan(&period, &person, &wire); err != nil {
			return err
		}
		var doc pb.Document
		if err := proto.Unmarshal(wire, &doc); err != nil {
			return err
		}
		if doc.Slip == nil {
			return errors.New("active payroll document has no payslip")
		}
		if err := byMonth[period].totals.addSlip(person, doc.Slip); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range groups {
		groups[i].finish()
	}
	return nil
}

func (r request) payrollCoverage(months []string, unit string, byMonth map[string]*payrollSummary) error {
	rows, err := r.tx.QueryContext(r.ctx, `WITH docs AS (
 SELECT doc,period,unit,person,assignment,owner,active,corrected,exchange_seq FROM current_documents
 WHERE period=ANY($1::text[]) AND ($2='' OR unit=$2)
 ), missing AS (
 SELECT e.period FROM expected_payroll_documents e
 LEFT JOIN docs d USING (doc,period,unit,person,assignment)
 WHERE e.period=ANY($1::text[]) AND ($2='' OR e.unit=$2) AND d.active IS DISTINCT FROM true
 UNION ALL
 SELECT s.period FROM statuses s
 WHERE s.period=ANY($1::text[]) AND ($2='' OR s.unit=$2) AND s.kind<>'ok'
 AND NOT EXISTS (SELECT 1 FROM docs d WHERE d.period=s.period AND d.unit=s.unit
   AND d.owner=s.owner AND d.person=s.person AND d.assignment=s.assignment AND d.active)
 ), changes AS (
 SELECT d.period,max(e.recorded) AS updated,bool_or(NOT d.active) AS revoked,
   bool_or(d.active AND d.corrected) AS corrected
 FROM docs d JOIN exchange e ON e.seq=d.exchange_seq GROUP BY d.period
 )
 SELECT m.period,
 EXISTS (SELECT 1 FROM units WHERE NOT example_only AND ($2='' OR id=$2))
 AND NOT EXISTS (SELECT 1 FROM units u
   LEFT JOIN expected_payroll_periods p ON p.unit=u.id AND p.period=m.period
   WHERE NOT u.example_only AND ($2='' OR u.id=$2) AND p.unit IS NULL),
 m.period IN (SELECT period FROM missing),c.updated,coalesce(c.revoked,false),coalesce(c.corrected,false),
 EXISTS (SELECT 1 FROM statuses WHERE period=m.period AND ($2='' OR unit=$2) AND kind='delayed')
 FROM unnest($1::text[]) m(period) LEFT JOIN changes c ON c.period=m.period`, months, unit)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var period string
		var updated sql.NullTime
		var confirmed, missing, revoked, corrected, delayed bool
		if err := rows.Scan(&period, &confirmed, &missing, &updated, &revoked, &corrected, &delayed); err != nil {
			return err
		}
		group := byMonth[period]
		group.confirmed = group.confirmed && confirmed
		group.missing = group.missing || missing
		out := group.out
		out.UpdatedAt = max(out.UpdatedAt, stamp(updated))
		out.HasRevoked = out.HasRevoked || revoked
		out.HasCorrections = out.HasCorrections || corrected
		out.HasDelay = out.HasDelay || delayed
	}
	return rows.Err()
}

func (s *payrollSummary) finish() {
	out := s.out
	if len(s.totals.people) == 0 {
		switch {
		case s.missing || out.HasRevoked:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_WAITING
		case s.confirmed:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE
			out.Add, out.Take, out.Due, out.Employees = proto.Int64(0), proto.Int64(0), proto.Int64(0), proto.Int64(0)
		default:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_NO_DATA
		}
		return
	}
	s.totals.fill(out, !s.confirmed || s.missing || out.HasRevoked)
}

type payrollTotals struct {
	people                 map[string]struct{}
	add, take, due, payout payrollAmount
}

func (t *payrollTotals) addSlip(person string, slip *pb.Payslip) error {
	t.people[person] = struct{}{}
	for _, field := range []struct {
		total  *payrollAmount
		amount *int64
	}{{&t.add, slip.Add}, {&t.take, slip.Take}, {&t.due, slip.Due}, {&t.payout, slip.Payout}} {
		if err := field.total.accumulate(field.amount); err != nil {
			return err
		}
	}
	return nil
}

// fill requires at least one active payslip.
func (t *payrollTotals) fill(out *pb.PayrollSummaryResponse, incomplete bool) {
	count := int64(len(t.people))
	out.Employees = proto.Int64(count)
	add, take, due := t.add, t.take, t.due
	out.Add, out.Take, out.Due = add.value(), take.value(), due.value()
	out.Payout = t.payout.value()
	out.PartialPayout = t.payout.present && (incomplete || t.payout.unknown)
	out.PartialAdd = add.present && (incomplete || add.unknown)
	out.PartialTake = take.present && (incomplete || take.unknown)
	out.PartialDue = due.present && (incomplete || due.unknown)
	if !incomplete && !add.unknown {
		out.AverageAdd = proto.Int64(roundedMean(add.sum, count))
	}
	if !incomplete && !add.unknown && !take.unknown && !due.unknown && !out.PartialPayout {
		out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE
	} else {
		out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_PARTIAL
	}
}

func roundedMean(sum, count int64) int64 {
	quotient, remainder := sum/count, sum%count
	threshold := count/2 + count%2
	switch {
	case remainder >= threshold:
		return quotient + 1
	case remainder <= -threshold:
		return quotient - 1
	default:
		return quotient
	}
}
