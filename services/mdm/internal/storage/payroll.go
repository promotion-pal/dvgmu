package storage

import (
	"context"
	enum "fesmu/contract/mdm/enum"
	pb "fesmu/contract/mdm/service"
)

// Include sibling posts for each matched person and unit. Historical links must
// resolve the same way for one exported appointment and for a complete workbook.
// Leave and business trips are presence statuses, not grounds to hide a post.
func (s *EmployeeStorage) ResolveAssignments(ctx context.Context, numbers []string) ([]*pb.PayrollAssignment, error) {
	rows, err := s.db.WithContext(ctx).Raw(`SELECT e.id,u.uuid,e.employee_number,
 concat_ws(' ',u.last_name,u.first_name,nullif(u.patronymic,'')),
 e.payroll_organization,e.department,e.payroll_department,e.payroll_position,
 NOT EXISTS(SELECT FROM payroll_posts other WHERE other.user_id=e.user_id AND other.department=e.department
   AND other.employee_number IS NOT NULL AND other.id<>e.id),
 coalesce(e.payroll_first,''),coalesce(e.payroll_last,''),coalesce(e.payroll_legacy_assignment,'')
 FROM payroll_posts e JOIN users u ON u.id=e.user_id
 WHERE e.employee_number IS NOT NULL AND (e.user_id,e.department) IN
 (SELECT user_id,department FROM payroll_posts WHERE employee_number IN ?) AND u.status=?
 AND EXISTS (SELECT FROM user_roles r WHERE r.user_id=u.id AND r.role=?)
 ORDER BY e.id`, numbers, enum.UserStatus_USER_STATUS_ACTIVE, enum.UserRole_USER_ROLE_EMPLOYEE).Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []*pb.PayrollAssignment
	for rows.Next() {
		a := new(pb.PayrollAssignment)
		if err := rows.Scan(&a.EmployeeId, &a.UserUuid, &a.EmployeeNumber, &a.FullName, &a.Organization, &a.DepartmentId, &a.Department, &a.Position, &a.SoleInDepartment, &a.FirstPeriod, &a.LastPeriod, &a.LegacyAssignment); err != nil {
			return nil, err
		}
		result = append(result, a)
	}
	return result, rows.Err()
}
