package service

import (
	"context"
	"strings"

	"dvgmu/mdm/internal/domain/models"
	"dvgmu/mdm/internal/utils"
	enum "fesmu/contract/mdm/enum"
)

type EmployeeRepository interface {
	FetchByUserID(context.Context, int64) (*models.Employee, error)
	Upsert(context.Context, *models.Employee) error
	Organization(context.Context) ([]models.EmployeeDepartment, error)
	SaveDepartment(context.Context, int64, string) (*models.EmployeeDepartment, error)
	SaveSector(context.Context, int64, int64, string) (*models.EmployeeSector, error)
	SavePosition(context.Context, int64, int64, string) (*models.EmployeePosition, error)
	Directory(context.Context, int64, int, int64, string) ([]models.EmployeeDirectoryEntry, error)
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

func (s *EmployeeService) Directory(ctx context.Context, afterUserID int64, limit int, departmentID int64, userUUID string) ([]models.EmployeeDirectoryEntry, error) {
	if afterUserID < 0 || departmentID < 0 || limit < 1 || limit > 200 {
		return nil, utils.ErrInvalidUser
	}
	return s.repository.Directory(ctx, afterUserID, limit, departmentID, strings.TrimSpace(userUUID))
}

func (s *EmployeeService) Upsert(ctx context.Context, userID, positionID int64, status enum.UserEmployeeStatus) (*models.Employee, error) {
	employee, err := models.NewEmployee(userID, positionID, status)
	if err != nil {
		return nil, err
	}
	if err := s.repository.Upsert(ctx, employee); err != nil {
		return nil, err
	}
	return s.repository.FetchByUserID(ctx, userID)
}

func (s *EmployeeService) Organization(ctx context.Context) ([]models.EmployeeDepartment, error) {
	return s.repository.Organization(ctx)
}
func validCatalogName(name string) bool { return name != "" && len([]rune(name)) <= 160 }
func (s *EmployeeService) SaveDepartment(ctx context.Context, id int64, name string) (*models.EmployeeDepartment, error) {
	name = strings.TrimSpace(name)
	if !validCatalogName(name) {
		return nil, utils.ErrInvalidUser
	}
	return s.repository.SaveDepartment(ctx, id, name)
}
func (s *EmployeeService) SaveSector(ctx context.Context, id, departmentID int64, name string) (*models.EmployeeSector, error) {
	name = strings.TrimSpace(name)
	if departmentID <= 0 || !validCatalogName(name) {
		return nil, utils.ErrInvalidUser
	}
	return s.repository.SaveSector(ctx, id, departmentID, name)
}
func (s *EmployeeService) SavePosition(ctx context.Context, id, sectorID int64, name string) (*models.EmployeePosition, error) {
	name = strings.TrimSpace(name)
	if sectorID <= 0 || !validCatalogName(name) {
		return nil, utils.ErrInvalidUser
	}
	return s.repository.SavePosition(ctx, id, sectorID, name)
}
