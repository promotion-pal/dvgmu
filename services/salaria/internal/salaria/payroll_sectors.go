package salaria

import (
	"errors"

	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/proto"
)

// Only aggregate rows leave the server. Resolve each document against the roster
// for its own month, including when a person moves sectors within the year.
func (r request) payrollSectors(p *pb.PayrollAnalyticsRequest, months []string, out *pb.PayrollAnalyticsResponse) error {
	first, last := p.Period, p.Period
	if p.Annual {
		first, last = first[:4]+"-01", last[:4]+"-12"
	}
	catalog, err := r.tx.QueryContext(r.ctx, `SELECT sector,name,assignments FROM (
 SELECT DISTINCT ON (s.sector) s.sector,s.name,count(a.source_key) AS assignments
 FROM staffing_sectors s LEFT JOIN staffing_assignments a USING (unit,period,sector)
 WHERE s.unit=$1 AND s.period BETWEEN $2 AND $3
 GROUP BY s.sector,s.period,s.name ORDER BY s.sector,s.period DESC
 ) latest ORDER BY name,sector`, p.UnitId, first, last)
	if err != nil {
		return err
	}
	defer catalog.Close()
	byID := make(map[string]*pb.PayrollSectorSummary)
	for catalog.Next() {
		row := new(pb.PayrollSectorSummary)
		var count int64
		if err := catalog.Scan(&row.SectorId, &row.Name, &count); err != nil {
			return err
		}
		if !p.Annual {
			row.Assignments = &count
		}
		out.Sectors = append(out.Sectors, row)
		byID[row.SectorId] = row
	}
	if err := catalog.Err(); err != nil {
		return err
	}

	rows, err := r.tx.QueryContext(r.ctx, `SELECT coalesce(a.sector,''),d.person,d.document
 FROM current_documents d LEFT JOIN staffing_assignments a USING (unit,period,person,assignment,owner)
 WHERE d.unit=$1 AND d.period=ANY($2::text[]) AND d.active ORDER BY d.doc`, p.UnitId, months)
	if err != nil {
		return err
	}
	defer rows.Close()
	type totals struct {
		add    payrollAmount
		people map[string]struct{}
	}
	groups := make(map[string]*totals)
	for rows.Next() {
		var sector, person string
		var wire []byte
		if err := rows.Scan(&sector, &person, &wire); err != nil {
			return err
		}
		var doc pb.Document
		if err := proto.Unmarshal(wire, &doc); err != nil {
			return err
		}
		if doc.Slip == nil {
			return errors.New("active payroll document has no payslip")
		}
		group := groups[sector]
		if group == nil {
			group = &totals{people: make(map[string]struct{})}
			groups[sector] = group
		}
		group.people[person] = struct{}{}
		if err := group.add.accumulate(doc.Slip.Add); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if groups[""] != nil {
		row := &pb.PayrollSectorSummary{Name: "Без привязки к сектору"}
		byID[""] = row
		out.Sectors = append(out.Sectors, row)
	}
	for id, group := range groups {
		row := byID[id]
		row.Employees = int64(len(group.people))
		row.Add = group.add.value()
		row.PartialAdd = group.add.unknown && group.add.present
	}
	return nil
}
