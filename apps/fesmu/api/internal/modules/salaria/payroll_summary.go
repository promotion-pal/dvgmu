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
		return r.summarizePayroll(period, unit, out)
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

func (r request) payrollCoverage(period, unit string) (confirmed, missing bool, err error) {
	err = r.tx.QueryRowContext(r.ctx, `SELECT
 EXISTS (SELECT 1 FROM units WHERE NOT example_only AND ($2='' OR id=$2))
 AND NOT EXISTS (SELECT 1 FROM units u
   LEFT JOIN expected_payroll_periods p ON p.unit=u.id AND p.period=$1
   WHERE NOT u.example_only AND ($2='' OR u.id=$2) AND p.unit IS NULL),
 EXISTS (SELECT 1 FROM expected_payroll_documents e
   LEFT JOIN current_documents d USING (doc,period,unit,person,assignment)
   WHERE e.period=$1 AND ($2='' OR e.unit=$2) AND d.active IS DISTINCT FROM true)
 OR EXISTS (SELECT 1 FROM statuses s
   WHERE s.period=$1 AND ($2='' OR s.unit=$2) AND s.kind<>'ok'
   AND NOT EXISTS (SELECT 1 FROM current_documents d WHERE d.period=s.period AND d.unit=s.unit
      AND d.owner=s.owner AND d.person=s.person AND d.assignment=s.assignment AND d.active))`, period, unit).Scan(&confirmed, &missing)
	return
}

func (r request) summarizePayroll(period, unit string, out *pb.PayrollSummaryResponse) error {
	return r.summarizePayrollMonths([]string{period}, unit, out)
}

func (r request) summarizePayrollMonths(months []string, unit string, out *pb.PayrollSummaryResponse) error {
	if len(months) == 0 {
		out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_NO_DATA
		return nil
	}
	confirmed, missing := true, false
	for _, period := range months {
		covered, outstanding, err := r.payrollCoverage(period, unit)
		if err != nil {
			return err
		}
		confirmed = confirmed && covered
		missing = missing || outstanding
	}
	var updated sql.NullTime
	if err := r.tx.QueryRowContext(r.ctx, `SELECT max(e.recorded),coalesce(bool_or(NOT d.active),false),
 coalesce(bool_or(d.active AND d.corrected),false),
 EXISTS (SELECT 1 FROM statuses WHERE period=ANY($1::text[]) AND ($2='' OR unit=$2) AND kind='delayed')
 FROM current_documents d JOIN exchange e ON e.seq=d.exchange_seq
 WHERE d.period=ANY($1::text[]) AND ($2='' OR d.unit=$2)`, months, unit).
		Scan(&updated, &out.HasRevoked, &out.HasCorrections, &out.HasDelay); err != nil {
		return err
	}
	out.UpdatedAt = stamp(updated)
	rows, err := r.tx.QueryContext(r.ctx, `SELECT person,document FROM current_documents
 WHERE period=ANY($1::text[]) AND ($2='' OR unit=$2) AND active ORDER BY doc`, months, unit)
	if err != nil {
		return err
	}
	defer rows.Close()
	totals := payrollTotals{people: make(map[string]struct{})}
	for rows.Next() {
		var person string
		var wire []byte
		if err := rows.Scan(&person, &wire); err != nil {
			return err
		}
		var doc pb.Document
		if err := proto.Unmarshal(wire, &doc); err != nil {
			return err
		}
		if doc.Slip == nil {
			return errors.New("active payroll document has no payslip")
		}
		if err := totals.addSlip(person, doc.Slip); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(totals.people) == 0 {
		switch {
		case missing || out.HasRevoked:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_WAITING
		case confirmed:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE
			out.Add, out.Take, out.Due, out.Employees = proto.Int64(0), proto.Int64(0), proto.Int64(0), proto.Int64(0)
		default:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_NO_DATA
		}
		return nil
	}
	totals.fill(out, !confirmed || missing)
	return nil
}

type payrollTotals struct {
	people         map[string]struct{}
	add, take, due payrollAmount
}

func (t *payrollTotals) addSlip(person string, slip *pb.Payslip) error {
	t.people[person] = struct{}{}
	for _, field := range []struct {
		total  *payrollAmount
		amount *int64
	}{{&t.add, slip.Add}, {&t.take, slip.Take}, {&t.due, slip.Due}} {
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
	out.PartialAdd = add.present && (incomplete || add.unknown)
	out.PartialTake = take.present && (incomplete || take.unknown)
	out.PartialDue = due.present && (incomplete || due.unknown)
	if !incomplete && !add.unknown {
		out.AverageAdd = proto.Int64(roundedMean(add.sum, count))
	}
	if !incomplete && !add.unknown && !take.unknown && !due.unknown {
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
