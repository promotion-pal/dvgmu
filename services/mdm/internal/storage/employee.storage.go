package storage

import (
	"context"
	"fmt"

	"dvgmu/mdm/internal/domain/models"
	"gorm.io/gorm"
)

type EmployeeStorage struct{ db *gorm.DB }

func NewEmployeeStorage(db *gorm.DB) *EmployeeStorage { return &EmployeeStorage{db: db} }

func (s *EmployeeStorage) FetchByUserID(ctx context.Context, userID int64) (*models.Employee, error) {
	var employee models.Employee
	err := s.db.WithContext(ctx).Where("user_id = ?", userID).First(&employee).Error
	if err == nil {
		return &employee, nil
	}
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	return nil, fmt.Errorf("fetch employee profile for MDM user %d: %w", userID, err)
}

func (s *EmployeeStorage) Upsert(ctx context.Context, employee *models.Employee) error {
	db := s.db.WithContext(ctx)
	var existing models.Employee
	err := db.Where("user_id = ?", employee.UserID).First(&existing).Error
	if err == gorm.ErrRecordNotFound {
		if err := db.Create(employee).Error; err != nil {
			return fmt.Errorf("create employee profile: %w", err)
		}
		return nil
	}
	if err != nil {
		return fmt.Errorf("find employee profile for MDM user %d: %w", employee.UserID, err)
	}
	if err := db.Model(&existing).Updates(map[string]any{
		"department": employee.Department, "status": employee.Status, "position": employee.Position, "updated_at": employee.UpdatedAt,
	}).Error; err != nil {
		return fmt.Errorf("update employee profile for MDM user %d: %w", employee.UserID, err)
	}
	return nil
}
