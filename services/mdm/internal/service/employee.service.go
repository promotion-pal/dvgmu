package service

import (
	"context"

	"dvgmu/mdm/internal/domain/models"
	"dvgmu/mdm/internal/utils"
	enum "fesmu/contract/mdm/enum"
)

type EmployeeRepository interface {
	FetchByUserID(context.Context, int64) (*models.Employee, error)
	Upsert(context.Context, *models.Employee) error
}

type EmployeeService struct{ repository EmployeeRepository }

func NewEmployeeService(repository EmployeeRepository) *EmployeeService {
	return &EmployeeService{repository: repository}
}

func (s *EmployeeService) FetchByUserID(ctx context.Context, userID int64) (*models.Employee, error) {
	if userID <= 0 {
		return nil, utils.ErrInvalidUser
	}
	return s.repository.FetchByUserID(ctx, userID)
}

func (s *EmployeeService) Upsert(ctx context.Context, userID int64, department enum.UserEmployeeDepartment, status enum.UserEmployeeStatus, position string) (*models.Employee, error) {
	employee, err := models.NewEmployee(userID, department, status, position)
	if err != nil {
		return nil, err
	}
	if err := s.repository.Upsert(ctx, employee); err != nil {
		return nil, err
	}
	return s.repository.FetchByUserID(ctx, userID)
}
