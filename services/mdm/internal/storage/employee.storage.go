package storage

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"dvgmu/mdm/internal/domain/models"
	"gorm.io/gorm"
)

type EmployeeStorage struct{ db *gorm.DB }

func NewEmployeeStorage(db *gorm.DB) *EmployeeStorage { return &EmployeeStorage{db: db} }

func (s *EmployeeStorage) FetchByUserID(ctx context.Context, userID int64) (*models.Employee, error) {
	var employee models.Employee
	err := s.db.WithContext(ctx).Preload("Appointments.Position").Where("user_id = ?", userID).First(&employee).Error
	if err == nil {
		return &employee, nil
	}
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	return nil, fmt.Errorf("fetch employee profile for MDM user %d: %w", userID, err)
}

func (s *EmployeeStorage) Directory(ctx context.Context, afterUserID int64, limit int, departmentID int64, userUUID string) ([]models.EmployeeDirectoryEntry, error) {
	if limit < 1 || limit > 200 {
		limit = 100
	}
	type row struct {
		UserID                                int64
		UUID, LastName, FirstName, Patronymic string
	}
	query := s.db.WithContext(ctx).Table("employees AS employee").
		Select("users.id AS user_id, users.uuid, users.last_name, users.first_name, users.patronymic").
		Joins("JOIN users ON users.id = employee.user_id").
		Joins("JOIN user_roles ON user_roles.user_id = users.id AND user_roles.role = ?", 2).
		Where("users.status = ? AND employee.status = ?", 1, 1).
		Order("users.id")
	if userUUID != "" {
		query = query.Where("users.uuid = ?", strings.TrimSpace(userUUID))
	}
	if afterUserID > 0 {
		query = query.Where("users.id > ?", afterUserID)
	}
	if departmentID > 0 {
		query = query.Where(`EXISTS (SELECT 1 FROM employee_appointments ea JOIN employee_positions ep ON ep.id = ea.position_id JOIN employee_sectors es ON es.id = ep.sector_id JOIN employee_departments ed ON ed.id = es.department_id WHERE ea.employee_id = employee.id AND es.department_id = ? AND lower(ed.name) LIKE '%кафедр%')`, departmentID)
	}
	var rows []row
	if err := query.Limit(limit + 1).Scan(&rows).Error; err != nil {
		return nil, fmt.Errorf("fetch MDM employee directory: %w", err)
	}
	more := len(rows) > limit
	if more {
		rows = rows[:limit]
	}
	ids := make([]int64, 0, len(rows))
	byUser := make(map[int64]*models.EmployeeDirectoryEntry, len(rows))
	for i := range rows {
		item := &models.EmployeeDirectoryEntry{UserID: rows[i].UserID, UUID: rows[i].UUID, FullName: strings.TrimSpace(strings.Join([]string{rows[i].LastName, rows[i].FirstName, rows[i].Patronymic}, " "))}
		byUser[item.UserID] = item
		ids = append(ids, item.UserID)
	}
	if len(ids) == 0 {
		return []models.EmployeeDirectoryEntry{}, nil
	}
	type departmentRow struct {
		UserID       int64
		DepartmentID int64
	}
	var departments []departmentRow
	err := s.db.WithContext(ctx).Table("employee_appointments AS ea").
		Select("employee.user_id, employee_sectors.department_id").
		Joins("JOIN employees AS employee ON employee.id = ea.employee_id").
		Joins("JOIN employee_positions ON employee_positions.id = ea.position_id").
		Joins("JOIN employee_sectors ON employee_sectors.id = employee_positions.sector_id").
		Joins("JOIN employee_departments ON employee_departments.id = employee_sectors.department_id").
		Where("lower(employee_departments.name) LIKE '%кафедр%'").
		Where("employee.user_id IN ?", ids).Scan(&departments).Error
	if err != nil {
		return nil, fmt.Errorf("fetch employee departments for schedule: %w", err)
	}
	for _, item := range departments {
		if target := byUser[item.UserID]; target != nil && item.DepartmentID > 0 && !slices.Contains(target.DepartmentIDs, item.DepartmentID) {
			target.DepartmentIDs = append(target.DepartmentIDs, item.DepartmentID)
		}
	}
	out := make([]models.EmployeeDirectoryEntry, 0, len(rows))
	for _, item := range rows {
		target := byUser[item.UserID]
		slices.Sort(target.DepartmentIDs)
		out = append(out, *target)
	}
	return out, nil
}

func (s *EmployeeStorage) Upsert(ctx context.Context, employee *models.Employee) error {
	db := s.db.WithContext(ctx)
	return db.Transaction(func(tx *gorm.DB) error {
		var existing models.Employee
		err := tx.Where("user_id = ?", employee.UserID).First(&existing).Error
		if err == gorm.ErrRecordNotFound {
			if err := tx.Create(employee).Error; err != nil {
				return fmt.Errorf("create employee profile: %w", err)
			}
			existing = *employee
		} else if err != nil {
			return fmt.Errorf("find employee profile for MDM user %d: %w", employee.UserID, err)
		} else if err := tx.Model(&existing).Updates(map[string]any{"status": employee.Status, "updated_at": employee.UpdatedAt}).Error; err != nil {
			return fmt.Errorf("update employee profile for MDM user %d: %w", employee.UserID, err)
		}
		if employee.PositionID > 0 {
			var appointment models.EmployeeAppointment
			err := tx.Where("employee_id = ? AND position_id = ? AND source_row IS NULL", existing.ID, employee.PositionID).First(&appointment).Error
			if err == gorm.ErrRecordNotFound {
				if err := tx.Create(&models.EmployeeAppointment{EmployeeID: existing.ID, PositionID: employee.PositionID}).Error; err != nil {
					return fmt.Errorf("create employee appointment: %w", err)
				}
			} else if err != nil {
				return fmt.Errorf("find employee appointment: %w", err)
			}
		}
		return nil
	})
}

func (s *EmployeeStorage) Organization(ctx context.Context) ([]models.EmployeeDepartment, error) {
	var departments []models.EmployeeDepartment
	err := s.db.WithContext(ctx).Preload("Sectors.Positions").Order("name").Find(&departments).Error
	return departments, err
}
func (s *EmployeeStorage) SaveDepartment(ctx context.Context, id int64, name string) (*models.EmployeeDepartment, error) {
	item := models.EmployeeDepartment{ID: id, Name: name}
	err := s.db.WithContext(ctx).Where("id = ?", id).Assign(map[string]any{"name": name, "updated_at": gorm.Expr("now()")}).FirstOrCreate(&item).Error
	return &item, err
}
func (s *EmployeeStorage) SaveSector(ctx context.Context, id, departmentID int64, name string) (*models.EmployeeSector, error) {
	item := models.EmployeeSector{ID: id, DepartmentID: departmentID, Name: name}
	err := s.db.WithContext(ctx).Where("id = ?", id).Assign(map[string]any{"department_id": departmentID, "name": name}).FirstOrCreate(&item).Error
	return &item, err
}
func (s *EmployeeStorage) SavePosition(ctx context.Context, id, sectorID int64, name string) (*models.EmployeePosition, error) {
	item := models.EmployeePosition{ID: id, SectorID: sectorID, Name: name}
	err := s.db.WithContext(ctx).Where("id = ?", id).Assign(map[string]any{"sector_id": sectorID, "name": name}).FirstOrCreate(&item).Error
	return &item, err
}
