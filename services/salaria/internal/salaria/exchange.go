package salaria

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

// Event is the provisional internal input, not a public endpoint or a 1C contract.
// Version orders all revisions (including withdrawals); status streams are ordered
// separately per profile, appointment, department and month.
type Event struct {
	Key, Person, Assignment, Unit, Kind string
	Document                            *pb.Document
	PDF                                 []byte
	Approved                            bool
}

func validPeriod(p string) bool {
	_, err := time.Parse("2006-01", p)
	return err == nil && len(p) == 7 && p[:4] != "0000"
}

func validDate(d string) bool {
	if d == "" {
		return true
	}
	_, err := time.Parse("2006-01-02", d)
	return err == nil
}

func validAmount(v *int64) bool { return v == nil || (*v >= -1e12 && *v <= 1e12) }

func validate(e Event) bool {
	d := e.Document
	if strings.TrimSpace(e.Key) == "" || e.Person == "" || e.Assignment == "" || d == nil || !validPeriod(d.Period) || d.Version == 0 || !validDate(d.Expected) || !validDate(d.Received) {
		return false
	}
	switch e.Kind {
	case "publish":
		s := d.Slip
		if d.Id == "" || d.Job == "" || d.Department == "" || s == nil || s.Employee == "" || !validDate(s.Formed) || !validDate(s.Updated) {
			return false
		}
		// Keep the JS integer-kopeck model exact at the local exchange boundary.
		for _, v := range []*int64{s.Salary, s.Payout, s.Add, s.Take, s.Paid, s.Due, s.Before, s.After, s.Income, s.PropertyDeduction, s.BalanceDue} {
			if !validAmount(v) {
				return false
			}
		}
		if len(e.PDF) > 0 && !bytes.HasPrefix(e.PDF, []byte("%PDF-")) {
			return false
		}
		seen := map[string]bool{}
		for _, group := range [][]*pb.Row{s.Earnings, s.Deductions, s.Payments} {
			for _, r := range group {
				if r == nil || !validAmount(r.Amount) || r.Id == "" || seen[r.Id] || r.Label == "" {
					return false
				}
				seen[r.Id] = true
			}
		}
		return true
	case "revoke":
		return d.Id != "" && d.Job != "" && d.Department != "" && d.Slip == nil && len(e.PDF) == 0
	case "pending", "awaiting", "delayed", "ok":
		return d.Id == "" && d.Slip == nil && len(e.PDF) == 0
	default:
		return false
	}
}

// Serialize local imports, including first publication and duplicate delivery.
// Readers hold the shared lock until their audit entry is committed.
const exchangeLock = 705162

var ErrKeyReused = errors.New("event key reused")

// Rejected records are scoped to the supplied unit. Store only safe metadata,
// never the malformed payload. A separate key allows a repaired delivery.
func RejectInput(ctx context.Context, db *sql.DB, unit string, d *pb.Document, reason string, raw []byte) (string, error) {
	var period string
	if validPeriod(d.GetPeriod()) {
		period = d.GetPeriod()
	}
	hash := sha256.Sum256(raw)
	key := fmt.Sprintf("rejected-%x", hash[:16])
	_, err := db.ExecContext(ctx, `INSERT INTO exchange(event,fingerprint,unit,period,doc,version,result)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(event) DO NOTHING`, key, hash[:], unit, period, d.GetId(), d.GetVersion(), reason)
	return reason, err
}

func Apply(ctx context.Context, db *sql.DB, e Event) (string, error) {
	data, err := json.Marshal(e)
	if err != nil {
		return "", err
	}
	if e.Document == nil || strings.TrimSpace(e.Key) == "" || strings.HasPrefix(e.Key, "rejected-") {
		return RejectInput(ctx, db, e.Unit, e.Document, "invalid", data)
	}
	hash := sha256.Sum256(data)
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock($1)", exchangeLock); err != nil {
		return "", err
	}
	result, err := applyLocked(ctx, tx, e, hash)
	if err != nil {
		return "", err
	}
	return result, tx.Commit()
}

// Caller owns the transaction and the exclusive exchange lock.
func applyLocked(ctx context.Context, tx *sql.Tx, e Event, hash [32]byte) (string, error) {
	var err error
	var fingerprint []byte
	var result string
	err = tx.QueryRowContext(ctx, "SELECT fingerprint,result FROM exchange WHERE event=$1", e.Key).Scan(&fingerprint, &result)
	if err == nil {
		if !bytes.Equal(hash[:], fingerprint) {
			return "", ErrKeyReused
		}
		return result, nil
	}
	if err != sql.ErrNoRows {
		return "", err
	}
	d := proto.Clone(e.Document).(*pb.Document)
	// Resolve the assignment AND ensure that all assignments of this person
	// resolve to a single MDM profile.
	var count, people int
	var mapped sql.NullString
	err = tx.QueryRowContext(ctx, `SELECT count(*) FILTER (WHERE assignment=$2 AND unit=$3),
 count(DISTINCT owner), min(owner::text) FROM mappings WHERE person=$1`, e.Person, e.Assignment, e.Unit).Scan(&count, &people, &mapped)
	if err != nil {
		return "", err
	}
	// An approved withdrawal for an existing appointment targets the frozen
	// owner, even if the current directory no longer resolves that person.
	if e.Kind == "revoke" && e.Approved {
		var old string
		err = tx.QueryRowContext(ctx, `SELECT owner FROM current_documents WHERE doc=$1 AND period=$2 AND person=$3 AND assignment=$4 AND unit=$5`, d.Id, d.Period, e.Person, e.Assignment, e.Unit).Scan(&old)
		if err != nil && err != sql.ErrNoRows {
			return "", err
		}
		if err == nil {
			mapped = sql.NullString{String: old, Valid: true}
			people = 1
			count = 1
		}
	}
	var owner sql.NullString
	var corrected bool
	switch {
	case !validPeriod(d.Period):
		d.Period = ""
		result = "invalid_period"
	case !validate(e):
		result = "invalid"
	case count == 0:
		result = "unmatched"
	case people != 1 || count != 1:
		result = "ambiguous"
	default:
		owner = mapped
		if d.Id == "" {
			result, err = applyStatus(ctx, tx, e, owner.String)
		} else {
			result, corrected, err = checkRevision(ctx, tx, e, d, owner.String)
		}
		if err != nil {
			return "", err
		}
	}
	var wire []byte
	if result == "published" || result == "corrected" || result == "revoked" {
		if len(e.PDF) == 0 {
			e.PDF = nil
		}
		d.HasPdf = len(e.PDF) > 0
		// The verified PDF hash includes the original exchange flag.
		d.Corrected = result == "corrected"
		if d.Received == "" {
			d.Received = time.Now().Format(time.DateOnly)
		}
		wire, err = proto.MarshalOptions{Deterministic: true}.Marshal(d)
		if err != nil {
			return "", err
		}

		if d.HasPdf {
			var matches bool
			err = tx.QueryRowContext(ctx, `SELECT pdf_matches($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
				d.Id, d.Version, d.Period, owner, e.Person, e.Assignment, e.Unit, wire, e.PDF).Scan(&matches)
			if err != nil {
				return "", err
			}
			if !matches {
				wire = nil
				result = "pdf_mismatch"
			}
		}
	}
	expected := d.Expected
	if !validDate(expected) {
		expected = ""
	}
	var seq int64
	err = tx.QueryRowContext(ctx, `INSERT INTO exchange(event,fingerprint,unit,period,doc,version,owner,result,expected)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING seq`, e.Key, hash[:], e.Unit, d.Period, d.Id, d.Version, owner, result, expected).Scan(&seq)
	if err != nil {
		return "", err
	}
	if wire != nil {
		_, err = tx.ExecContext(ctx, `INSERT INTO revisions(doc,version,period,person,assignment,unit,owner,document,active,corrected,pdf,exchange_seq)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, d.Id, d.Version, d.Period, e.Person, e.Assignment, e.Unit, owner, wire, d.Slip != nil, corrected, e.PDF, seq)
		if err != nil {
			return "", err
		}
		// Keep the last status sequence, so its replay cannot reintroduce a delay.
		if _, err = tx.ExecContext(ctx, `UPDATE statuses SET kind='ok',expected='' WHERE owner=$1 AND unit=$2 AND period=$3 AND person=$4 AND assignment=$5`, owner, e.Unit, d.Period, e.Person, e.Assignment); err != nil {
			return "", err
		}
	}
	return result, nil
}

func checkRevision(ctx context.Context, tx *sql.Tx, e Event, d *pb.Document, owner string) (string, bool, error) {
	if !e.Approved {
		return "unapproved", false, nil
	}
	var version uint32
	var same bool
	var previous []byte
	err := tx.QueryRowContext(ctx, `SELECT version, (owner=$2 AND period=$3 AND person=$4 AND assignment=$5 AND unit=$6), document
 FROM current_documents WHERE doc=$1`, d.Id, owner, d.Period, e.Person, e.Assignment, e.Unit).Scan(&version, &same, &previous)
	if err != nil && err != sql.ErrNoRows {
		return "", false, err
	}
	if err == nil && !same {
		return "conflict", false, nil
	}
	if d.Version <= version {
		return "stale", false, nil
	}
	// Source chronology must survive changes of delivery channel and withdrawals.
	if len(previous) > 0 {
		prior := new(pb.Document)
		if err := proto.Unmarshal(previous, prior); err != nil {
			return "", false, err
		}
		if prior.SourceVersion != 0 {
			if e.Kind == "revoke" {
				d.SourceId, d.SourceVersion = prior.SourceId, prior.SourceVersion
			} else if d.SourceId != prior.SourceId || d.SourceVersion <= prior.SourceVersion {
				return "conflict", false, nil
			}
		}
	}
	if e.Kind == "revoke" {
		return "revoked", false, nil
	}
	if version != 0 || d.Slip.GetUpdated() != "" {
		corrected, err := hasCorrection(previous, d)
		return "corrected", corrected, err
	}
	return "published", false, nil
}

func applyStatus(ctx context.Context, tx *sql.Tx, e Event, owner string) (string, error) {
	d := e.Document
	r, err := tx.ExecContext(ctx, `INSERT INTO statuses(owner,unit,period,sequence,kind,expected,person,assignment,job) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
 ON CONFLICT(owner,unit,person,assignment,period) DO UPDATE SET sequence=EXCLUDED.sequence,kind=EXCLUDED.kind,expected=EXCLUDED.expected,job=COALESCE(NULLIF(EXCLUDED.job,''),statuses.job)
 WHERE statuses.sequence<EXCLUDED.sequence`, owner, e.Unit, d.Period, d.Version, e.Kind, d.Expected, e.Person, e.Assignment, d.Job)
	if err != nil {
		return "", err
	}
	n, err := r.RowsAffected()
	if n == 0 {
		return "stale", err
	}
	return e.Kind, err
}
