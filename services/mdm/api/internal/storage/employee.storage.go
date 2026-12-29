package storage

import (
	"context"
	"dvgmu/api/internal/domain/models"
	"errors"
	"fesmu/contract/mdm/enum"
	pb "fesmu/contract/mdm/service"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Payroll history stays available to ResolveAssignments, but does not confer
// present-day membership or chair permissions. Bounds include both months.
const currentEmployee = `(employees.payroll_first IS NULL OR employees.payroll_first <= to_char(now() AT TIME ZONE 'Asia/Vladivostok','YYYY-MM'))
 AND (employees.payroll_last IS NULL OR employees.payroll_last >= to_char(now() AT TIME ZONE 'Asia/Vladivostok','YYYY-MM'))`

type EmployeeStorage struct {
	db *gorm.DB
}

func EmployeeStorageNew(db *gorm.DB) *EmployeeStorage {
	return &EmployeeStorage{db: db}
}

// EmployeeCreate идемпотентен: если у пользователя уже есть сотрудник в том
// же отделе, новая запись не вставляется, а возвращается id существующей.
func (s *EmployeeStorage) EmployeeCreate(ctx context.Context, employee *models.Employee) (int64, error) {
	db := s.db.WithContext(ctx)
	if employee.SourceKey != nil && *employee.SourceKey != "" {
		res := db.Clauses(clause.OnConflict{
			Columns:     []clause.Column{{Name: "source_key"}},
			TargetWhere: clause.Where{Exprs: []clause.Expression{clause.Expr{SQL: "source_key IS NOT NULL"}}},
			Where: clause.Where{Exprs: []clause.Expression{clause.Expr{SQL: `employees.employee_number IS NULL OR
              (employees.user_id,employees.department,employees.position)=(excluded.user_id,excluded.department,excluded.position)`}}},
			DoUpdates: clause.AssignmentColumns([]string{"user_id", "department", "status", "position", "updated_at"}),
		}).Create(employee)
		if res.Error != nil {
			return 0, res.Error
		}
		if res.RowsAffected == 0 {
			return 0, errors.New("cannot change the identity of a payroll assignment")
		}
		var existing models.Employee
		if err := db.Select("id").Where("source_key = ?", *employee.SourceKey).Take(&existing).Error; err != nil {
			return 0, err
		}
		return existing.ID, nil
	}

	var existing models.Employee
	err := db.Where("user_id = ? AND department = ? AND position = ? AND source_key IS NULL", employee.UserID, employee.Department, employee.Position).Take(&existing).Error
	if err == nil {
		if err := db.Model(&existing).Updates(map[string]any{"status": employee.Status, "updated_at": employee.UpdatedAt}).Error; err != nil {
			return 0, err
		}
		return existing.ID, nil
	}
	if err != gorm.ErrRecordNotFound {
		return 0, err
	}
	if err := db.Create(employee).Error; err != nil {
		return 0, err
	}
	return employee.ID, nil
}

// EmployeeFetch отдаёт действующие назначения вместе с их пользователем одним
// SQL JOIN (без отдельного запроса на каждого User).
func (s *EmployeeStorage) EmployeeFetch(ctx context.Context) ([]*models.Employee, error) {
	var records []*models.Employee

	if err := s.db.WithContext(ctx).Joins("User").Where(currentEmployee).Find(&records).Error; err != nil {
		return nil, err
	}

	return records, nil
}

// EmployeeDepartmentsSet приводит записи сотрудника человека ровно к deps:
// лишние удаляет, недостающие добавляет. Пустой deps — убрать все.
func (s *EmployeeStorage) EmployeeDepartmentsSet(ctx context.Context, userID int64, deps []enum.UserEmployeeDepartment) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var exists int64
		if err := tx.Model(&models.User{}).Where("id = ?", userID).Count(&exists).Error; err != nil {
			return err
		}
		if exists == 0 {
			return models.ErrUserNotFound
		}
		del := tx.Where("user_id = ?", userID)
		if len(deps) > 0 {
			del = del.Where("department NOT IN ?", deps)
		}
		if err := del.Where("source_key IS NULL").Delete(&models.Employee{}).Error; err != nil {
			return err
		}
		if len(deps) == 0 {
			return nil
		}
		for _, d := range deps {
			var count int64
			if err := tx.Model(&models.Employee{}).Where(currentEmployee).Where("user_id = ? AND department = ?", userID, d).Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				continue
			}
			row := models.Employee{UserID: userID, Department: d}
			if err := tx.Omit("User").Create(&row).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// Include sibling posts for each matched person and unit. Historical links must
// resolve the same way for one exported appointment and for a complete workbook.
// Leave and business trips are presence statuses, not grounds to hide a post.
func (s *EmployeeStorage) ResolveAssignments(ctx context.Context, numbers []string) ([]*pb.PayrollAssignment, error) {
	rows, err := s.db.WithContext(ctx).Raw(`SELECT e.id,u.uuid,e.employee_number,
 concat_ws(' ',u.last_name,u.first_name,nullif(u.patronymic,'')),
 e.payroll_organization,e.department,e.payroll_department,e.payroll_position,
 NOT EXISTS(SELECT FROM employees other WHERE other.user_id=e.user_id AND other.department=e.department
   AND other.employee_number IS NOT NULL AND other.id<>e.id),
 coalesce(e.payroll_first,''),coalesce(e.payroll_last,''),coalesce(e.payroll_legacy_assignment,'')
 FROM employees e JOIN users u ON u.id=e.user_id
 WHERE e.employee_number IS NOT NULL AND (e.user_id,e.department) IN
 (SELECT user_id,department FROM employees WHERE employee_number IN ?) AND u.status=?
 AND EXISTS (SELECT FROM user_roles r WHERE r.user_id=u.id AND r.role=?)
 ORDER BY e.id`, numbers, enum.UserStatus_USER_STATUS_ACTIVE, enum.UserRole_USER_ROLE_STAFF).Rows()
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
