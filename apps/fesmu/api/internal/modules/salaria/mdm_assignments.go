package salaria

import (
	"context"
	"database/sql"
	"net/http"
	"strconv"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	mdm "fesmu/contract/mdm/service"
	mc "fesmu/contract/mdm/service/serviceconnect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
)

type assignmentResolver func(context.Context, []string) ([]*mdm.PayrollAssignment, error)

func mdmResolver(url, token string) assignmentResolver {
	client := mc.NewPayrollDirectoryServiceClient(&http.Client{Timeout: 10 * time.Second}, url)
	return func(ctx context.Context, numbers []string) ([]*mdm.PayrollAssignment, error) {
		req := connect.NewRequest(&mdm.ResolveAssignmentsRequest{EmployeeNumbers: numbers})
		req.Header().Set("Authorization", "Bearer "+token)
		response, err := client.ResolveAssignments(ctx, req)
		if err != nil {
			return nil, unavailable
		}
		return response.Msg.Assignments, nil
	}
}

// Match the historical Salaria unit names used by both portal fixtures.
func payrollUnitID(id int32) string {
	switch id {
	case 17:
		return "nursing"
	case 70:
		return "it"
	}
	return "mdm-" + strconv.Itoa(int(id))
}

type resolvedAppointment struct {
	appointment
	employeeID  int64
	first, last string
}
type ownerUnit struct{ owner, unit string }

func (r request) importDirectory(items []*pb.ImportPayslipItem, resolve assignmentResolver) (map[importIdentity][]resolvedAppointment, error) {
	if resolve == nil {
		return nil, unavailable
	}
	var numbers []string
	seen := map[string]bool{}
	for _, item := range items {
		if item.Problem != "" {
			continue
		}
		n := item.Document.Slip.EmployeeNumber
		if utf8.RuneCountInString(n) > 80 {
			item.Problem = "Слишком длинный табельный номер"
			continue
		}
		if !seen[n] {
			numbers = append(numbers, n)
			seen[n] = true
		}
	}
	if len(numbers) == 0 {
		return nil, nil
	}
	records, err := resolve(r.ctx, numbers)
	if err != nil {
		return nil, unavailable
	}
	// Detect a number shared by different people before filtering by scope or
	// name. A matching name cannot disambiguate a reused payroll identity.
	type numberKey struct{ org, number string }
	owners := map[numberKey]string{}
	var ids []string
	// Peers returned for history resolution are restricted to owner/unit pairs
	// anchored by an explicitly requested number.
	anchored := map[ownerUnit]bool{}
	for _, a := range records {
		if seen[a.GetEmployeeNumber()] {
			anchored[ownerUnit{a.UserUuid, payrollUnitID(a.DepartmentId)}] = true
		}
	}
	for _, a := range records {
		id, err := uuid.Parse(a.GetUserUuid())
		if err != nil || id == uuid.Nil || a.EmployeeId <= 0 || a.DepartmentId <= 0 || a.EmployeeNumber == "" || !anchored[ownerUnit{a.UserUuid, payrollUnitID(a.DepartmentId)}] {
			return nil, unavailable
		}
		k := numberKey{normalized(a.Organization), a.EmployeeNumber}
		if prev, ok := owners[k]; ok && prev != a.UserUuid {
			owners[k] = ""
		} else {
			owners[k] = a.UserUuid
		}
		ids = append(ids, a.UserUuid)
	}
	if len(ids) == 0 {
		return nil, nil
	}
	allowed := map[string]bool{}
	err = r.rows(`SELECT u.id FROM effective_grants g JOIN units u ON u.id=g.unit
 WHERE g.actor=$1 AND g.permission='payslip_import' AND NOT u.example_only`, func(rows *sql.Rows) error {
		var id string
		if err := rows.Scan(&id); err != nil {
			return err
		}
		allowed[id] = true
		return nil
	})
	if err != nil {
		return nil, err
	}
	// A user can have multiple assignments, but must have a single person key
	// for the analytics headcount. Never choose between conflicting owners.
	people := map[string]string{}
	linked := map[int64]appointment{}
	legacy := map[ownerUnit][]appointment{}
	history := map[appointment]*pb.Document{}
	reserved := map[appointment]bool{}
	err = r.rows(`WITH last_slip AS (
 SELECT DISTINCT ON (d.owner,d.unit,d.person,d.assignment)
 d.owner,d.unit,d.person,d.assignment,d.document
 FROM current_documents d
 JOIN effective_grants g ON g.actor=$1 AND g.permission='payslip_import' AND g.unit=d.unit
 WHERE d.owner=ANY($2::uuid[])
 ORDER BY d.owner,d.unit,d.person,d.assignment,d.period DESC,d.version DESC,d.doc
 )
 SELECT m.person,m.assignment,m.unit,m.owner,coalesce(l.employee_id,0),d.document,
 EXISTS(SELECT FROM expected_payroll_documents e WHERE e.person=m.person AND e.assignment=m.assignment AND e.unit=m.unit)
 OR EXISTS(SELECT FROM statuses s WHERE s.person=m.person AND s.assignment=m.assignment AND s.unit=m.unit AND s.owner=m.owner)
 FROM mappings m LEFT JOIN mdm_assignment_links l USING(person,assignment,unit,owner)
 LEFT JOIN last_slip d ON d.person=m.person AND d.assignment=m.assignment AND d.unit=m.unit AND d.owner=m.owner AND l.employee_id IS NULL
 WHERE m.owner=ANY($2::uuid[])
 AND NOT EXISTS(SELECT FROM mappings m2 WHERE m2.person=m.person AND m2.owner<>m.owner)`, func(rows *sql.Rows) error {
		var a appointment
		var id int64
		var wire []byte
		var used bool
		if err := rows.Scan(&a.Person, &a.Assignment, &a.Unit, &a.Owner, &id, &wire, &used); err != nil {
			return err
		}
		if prev, ok := people[a.Owner]; ok && prev != a.Person {
			people[a.Owner] = ""
		} else {
			people[a.Owner] = a.Person
		}
		if id != 0 {
			linked[id] = a
		} else {
			k := ownerUnit{a.Owner, a.Unit}
			legacy[k] = append(legacy[k], a)
			reserved[a] = used || len(wire) > 0
			if len(wire) > 0 {
				d := new(pb.Document)
				if err := proto.Unmarshal(wire, d); err != nil {
					return err
				}
				history[a] = d
			}
		}
		return nil
	}, ids)
	if err != nil {
		return nil, err
	}
	// Do not assign an existing document stream by row order. Match an
	// authoritative HR key first, otherwise use the complete historic identity.
	matched := map[int64]appointment{}
	blocked := map[ownerUnit]bool{}
	byUnit := map[ownerUnit][]*mdm.PayrollAssignment{}
	for _, post := range records {
		k := ownerUnit{post.UserUuid, payrollUnitID(post.DepartmentId)}
		if !allowed[k.unit] {
			continue
		}
		if slot, ok := linked[post.EmployeeId]; ok {
			if post.LegacyAssignment != "" && post.LegacyAssignment != slot.Assignment {
				blocked[k] = true
			}
			continue
		}
		byUnit[k] = append(byUnit[k], post)
	}
	for k, posts := range byUnit {
		for _, old := range legacy[k] {
			var candidates []int64
			for _, post := range posts {
				if post.LegacyAssignment == old.Assignment {
					candidates = append(candidates, post.EmployeeId)
				}
			}
			if len(candidates) == 0 {
				for _, post := range posts {
					if post.LegacyAssignment != "" {
						continue
					}
					if singleLegacyMatch(legacy[k], history[old], post) || matchesPrevious(history[old], post) {
						candidates = append(candidates, post.EmployeeId)
					}
				}
			}
			if len(candidates) == 0 && !reserved[old] {
				continue
			}
			if len(candidates) != 1 || matched[candidates[0]].Person != "" {
				blocked[k] = true
				break
			}
			matched[candidates[0]] = old
		}
	}
	directory := map[importIdentity][]resolvedAppointment{}
	for _, a := range records {
		org := normalized(a.Organization)
		unit := payrollUnitID(a.DepartmentId)
		if !seen[a.EmployeeNumber] || !allowed[unit] || owners[numberKey{org, a.EmployeeNumber}] != a.UserUuid {
			continue
		}
		person, exists := people[a.UserUuid]
		if !exists {
			person = "mdm-" + a.UserUuid
		}
		if person == "" {
			continue
		}
		slot, ok := linked[a.EmployeeId]
		if blocked[ownerUnit{a.UserUuid, unit}] {
			continue
		}
		switch {
		case ok:
			if slot.Owner != a.UserUuid || slot.Unit != unit {
				slot = appointment{}
			}
		case matched[a.EmployeeId].Person != "":
			slot = matched[a.EmployeeId]
		case a.LegacyAssignment != "":
			// Retain an invalid candidate so it cannot make its namesake look unique.
			slot = appointment{}
		default:
			slot = appointment{person, "mdm-" + strconv.FormatInt(a.EmployeeId, 10), unit, a.UserUuid}
		}
		key := importIdentity{a.EmployeeNumber, org, normalized(a.FullName), normalized(a.Department), normalized(a.Position)}
		directory[key] = append(directory[key], resolvedAppointment{slot, a.EmployeeId, a.FirstPeriod, a.LastPeriod})
	}
	return directory, nil
}

func singleLegacyMatch(legacy []appointment, d *pb.Document, post *mdm.PayrollAssignment) bool {
	if len(legacy) != 1 || !post.SoleInDepartment {
		return false
	}
	// Old portal documents can omit the number and organisation. Never override
	// a known historical value using the mere fact that only one post remains.
	if d == nil {
		return true
	}
	s := d.GetSlip()
	return s != nil && (s.EmployeeNumber == "" || s.EmployeeNumber == post.EmployeeNumber) &&
		(s.Organization == "" || normalized(s.Organization) == normalized(post.Organization)) &&
		normalized(d.Department) == normalized(post.Department) && normalized(d.Job) == normalized(post.Position)
}

func matchesPrevious(d *pb.Document, post *mdm.PayrollAssignment) bool {
	s := d.GetSlip()
	return s != nil && s.EmployeeNumber == post.EmployeeNumber && normalized(s.Organization) == normalized(post.Organization) &&
		normalized(d.Department) == normalized(post.Department) && normalized(d.Job) == normalized(post.Position)
}

// Only the confirmed transaction may create a profile or bind a post.
// Existing mappings, documents and access rights are never reassigned.
func (r request) bindAppointment(p importPlan) error {
	a := p.slot
	if _, err := r.tx.ExecContext(r.ctx, "INSERT INTO profiles(id,name) VALUES($1,$2) ON CONFLICT DO NOTHING", a.Owner, p.item.Document.Slip.Employee); err != nil {
		return err
	}
	if _, err := r.tx.ExecContext(r.ctx, `INSERT INTO mappings(person,assignment,unit,owner)
 VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, a.Person, a.Assignment, a.Unit, a.Owner); err != nil {
		return err
	}
	_, err := r.tx.ExecContext(r.ctx, `INSERT INTO mdm_assignment_links(employee_id,person,assignment,unit,owner)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT (employee_id) DO NOTHING`, p.employeeID, a.Person, a.Assignment, a.Unit, a.Owner)
	if err != nil {
		return err
	}
	var same bool
	if err = r.tx.QueryRowContext(r.ctx, `SELECT person=$2 AND assignment=$3 AND unit=$4 AND owner=$5
 FROM mdm_assignment_links WHERE employee_id=$1`, p.employeeID, a.Person, a.Assignment, a.Unit, a.Owner).Scan(&same); err != nil {
		return err
	}
	if !same {
		return unavailable
	}
	return nil
}
