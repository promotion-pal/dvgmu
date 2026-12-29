package salaria

import (
	"context"
	"database/sql"

	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

func slipContent(d *pb.Document, paymentChanged bool) *pb.Document {
	d = proto.CloneOf(d)
	d.Version, d.Received, d.Expected = 0, "", ""
	d.Corrected, d.HasPdf = false, false
	if s := d.Slip; s != nil {
		if paymentChanged || d.SourceVersion==0 {s.Updated = ""}
		if paymentChanged {
			s.Paid, s.Due, s.BalanceDue = nil, nil, nil
			if s.Payout != nil {
				s.After = nil
			}
			s.Payments = nil
		}
	}
	return d
}

func hasCorrection(previous []byte, current *pb.Document) (bool, error) {
	if previous == nil {
		return false, nil
	}
	prior := new(pb.Document)
	if err := proto.Unmarshal(previous, prior); err != nil {
		return false, err
	}
	// A change of source metadata alone is not a correction of the amounts.
	prior.SourceId, prior.SourceVersion = current.SourceId, current.SourceVersion
	a, b := prior.Slip, current.Slip
 if a!=nil && b!=nil {a.Updated=b.Updated}
	paymentChanged := a != nil && b != nil && !proto.Equal(
		&pb.Payslip{Paid: a.Paid, Payments: a.Payments},
		&pb.Payslip{Paid: b.Paid, Payments: b.Payments})
	return !proto.Equal(slipContent(prior, paymentChanged), slipContent(current, paymentChanged)), nil
}

func ReclassifyCorrections(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock($1)", exchangeLock); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT exchange_seq, document, previous, corrected FROM (
 SELECT exchange_seq, document, lag(document) OVER (PARTITION BY doc ORDER BY version) AS previous, active, corrected
 FROM revisions
 ) ordered WHERE active`)
	if err != nil {
		return err
	}
	defer rows.Close()

	var sequences []int64
	var flags []bool
	for rows.Next() {
		var seq int64
		var wire, previous []byte
		var stored bool
		if err := rows.Scan(&seq, &wire, &previous, &stored); err != nil {
			return err
		}
		current := new(pb.Document)
		if err := proto.Unmarshal(wire, current); err != nil {
			return err
		}
		corrected, err := hasCorrection(previous, current)
		if err != nil {
			return err
		}
		if corrected != stored {
			sequences = append(sequences, seq)
			flags = append(flags, corrected)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(sequences) > 0 {
		_, err = tx.ExecContext(ctx, `UPDATE revisions r SET corrected = c.corrected
 FROM unnest($1::bigint[], $2::boolean[]) AS c(seq, corrected)
 WHERE r.exchange_seq = c.seq`, sequences, flags)
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}
