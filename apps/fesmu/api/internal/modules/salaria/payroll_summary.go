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
		if !validPeriod(period) {
			return invalidPayrollRequest("invalid period")
		}
		out.Period = period
		if unit != "" {
			out.Unit = &pb.PayrollUnit{Id: unit}
			if err := r.tx.QueryRowContext(r.ctx, "SELECT name FROM units WHERE id=$1", unit).Scan(&out.Unit.Name); err != nil {
				return err
			}
		}
		return r.summarizePayroll(period, unit, out)
	})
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
   WHERE e.period=$1 AND ($2='' OR e.unit=$2) AND d.active IS DISTINCT FROM true)`, period, unit).Scan(&confirmed, &missing)
	return
}

func (r request) summarizePayroll(period, unit string, out *pb.PayrollSummaryResponse) error {
	confirmed, missing, err := r.payrollCoverage(period, unit)
	if err != nil {
		return err
	}
	var updated sql.NullTime
	if err := r.tx.QueryRowContext(r.ctx, `SELECT max(e.recorded)
 FROM current_documents d JOIN exchange e ON e.seq=d.exchange_seq
 WHERE d.period=$1 AND ($2='' OR d.unit=$2)`, period, unit).Scan(&updated); err != nil {
		return err
	}
	out.UpdatedAt = stamp(updated)
	rows, err := r.tx.QueryContext(r.ctx, `SELECT person,document FROM current_documents
 WHERE period=$1 AND ($2='' OR unit=$2) AND active ORDER BY doc`, period, unit)
	if err != nil {
		return err
	}
	defer rows.Close()
	people := make(map[string]struct{})
	var add, take, due payrollAmount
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
		people[person] = struct{}{}
		for _, field := range []struct {
			total  *payrollAmount
			amount *int64
		}{{&add, doc.Slip.Add}, {&take, doc.Slip.Take}, {&due, doc.Slip.Due}} {
			if err := field.total.accumulate(field.amount); err != nil {
				return err
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(people) == 0 {
		switch {
		case missing:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_WAITING
		case confirmed:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE
			out.Add, out.Take, out.Due, out.Employees = proto.Int64(0), proto.Int64(0), proto.Int64(0), proto.Int64(0)
		default:
			out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_NO_DATA
		}
		return nil
	}
	count := int64(len(people))
	out.Employees = proto.Int64(count)
	out.Add, out.Take, out.Due = add.value(), take.value(), due.value()
	if confirmed && !missing && !add.unknown {
		out.AverageAdd = proto.Int64(roundedMean(add.sum, count))
	}
	if confirmed && !missing && !add.unknown && !take.unknown && !due.unknown {
		out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_COMPLETE
	} else {
		out.Coverage = pb.PayrollCoverage_PAYROLL_COVERAGE_PARTIAL
	}
	return nil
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
