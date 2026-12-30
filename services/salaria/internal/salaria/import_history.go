package salaria

import (
	"context"
	"database/sql"
	"encoding/json"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
)

// Only server-defined reasons and row coordinates enter the journal. Excel
// sheet names, numbers, employee names and amounts may contain private data.
type importLogRow struct {
	Unit, Period, Status, Reason, Doc string
	Sheet, Row, Version, Source       uint32
}

func (r request) logImport(batch string, items []*pb.ImportPayslipItem, plans []importPlan, committed bool) error {
	units := map[*pb.ImportPayslipItem]string{}
	for _, p := range plans {
		units[p.item] = p.slot.Unit
	}
	// Attribute failed rows to an authorized unit only when the department
	// label is unambiguous. Others stay private to the submitting accountant.
	labels := map[string]string{}
	if !committed {
		if err := r.rows(`SELECT u.name,CASE WHEN EXISTS (SELECT FROM `+r.staffGrants()+` g WHERE g.actor=$1 AND g.unit=u.id AND g.permission='payslip_import') THEN u.id ELSE '' END FROM units u WHERE NOT u.example_only`, func(rows *sql.Rows) error {
			var label, unit string
			if err := rows.Scan(&label, &unit); err != nil {
				return err
			}
			k := normalized(label)
			if _, ok := labels[k]; ok {
				unit = ""
			}
			labels[k] = unit
			return nil
		}); err != nil {
			return err
		}
	}
	var records []importLogRow
	for _, item := range items {
		// Record errors even for an all-invalid file. Never log a proposed
		// document as published until the transaction has actually applied it.
		if committed && item.Status != "published" && item.Status != "corrected" || !committed && item.Status != "error" && item.Status != "duplicate" {
			continue
		}
		d := item.Document
		unit := units[item]
		if unit == "" {
			unit = labels[normalized(d.GetDepartment())]
		}
		records = append(records, importLogRow{unit, d.GetPeriod(), item.Status, item.Problem, d.GetId(), item.SheetIndex, item.Row, d.GetVersion(), d.GetSourceVersion()})
	}
	if len(records) == 0 {
		return nil
	}
	data, err := json.Marshal(records)
	if err != nil {
		return err
	}
	_, err = r.tx.ExecContext(r.ctx, `INSERT INTO xlsx_log(batch,actor,unit,period,sheet_index,start_row,status,reason,doc,version,source_version)
 SELECT $1,$2,nullif("Unit",''),"Period","Sheet","Row","Status","Reason","Doc","Version","Source"
 FROM jsonb_to_recordset($3::jsonb) AS t("Unit" text,"Period" text,"Status" text,"Reason" text,"Doc" text,"Sheet" int,"Row" int,"Version" bigint,"Source" bigint)`, batch, r.actor, data)
	return err
}

func (m *Module) ImportHistory(ctx context.Context, in *connect.Request[pb.LogRequest]) (*connect.Response[pb.ImportHistoryResponse], error) {
	return serve(ctx, m, func(r request, out *pb.ImportHistoryResponse) error {
		var importer bool
		if err := r.tx.QueryRowContext(r.ctx, "SELECT EXISTS(SELECT FROM "+r.staffGrants()+" g WHERE actor=$1 AND permission='payslip_import')", r.actor).Scan(&importer); err != nil {
			return err
		}
		if !importer && !r.monitor {
			return denied
		}
		var last int64
		return r.rows(`SELECT l.seq,l.recorded,l.batch,coalesce(u.name,''),l.period,l.sheet_index,l.start_row,l.status,l.reason,l.doc,l.version,l.source_version
 FROM xlsx_log l LEFT JOIN units u ON u.id=l.unit
 WHERE ($2::bigint=0 OR l.seq<$2) AND EXISTS (
 SELECT FROM `+r.staffGrants()+` g WHERE g.actor=$1 AND
 ((g.permission='monitor' AND g.unit=l.unit) OR
 (g.permission='payslip_import' AND l.actor=$1 AND (g.unit=l.unit OR l.unit IS NULL))))
 ORDER BY l.seq DESC LIMIT $3`, func(rows *sql.Rows) error {
			if len(out.Records) == pageSize {
				out.Next = last
				return nil
			}
			var at sql.NullTime
			entry := new(pb.ImportRecord)
			if err := rows.Scan(&last, &at, &entry.Batch, &entry.Unit, &entry.Period, &entry.SheetIndex, &entry.Row, &entry.Status, &entry.Problem, &entry.DocumentId, &entry.Version, &entry.SourceVersion); err != nil {
				return err
			}
			entry.Time = stamp(at)
			out.Records = append(out.Records, entry)
			return nil
		}, in.Msg.Before, pageSize+1)
	})
}
