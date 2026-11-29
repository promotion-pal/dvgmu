package models

import (
	"strings"
	"time"

	"dvgmu/mdm/internal/utils"
	entity "fesmu/contract/mdm/entity"
	enum "fesmu/contract/mdm/enum"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Employee struct {
	ID         int64                       `gorm:"primaryKey;autoIncrement"`
	UserID     int64                       `gorm:"not null;uniqueIndex"`
	Department enum.UserEmployeeDepartment `gorm:"not null"`
	Status     enum.UserEmployeeStatus     `gorm:"not null"`
	Position   string                      `gorm:"size:255;not null"`
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

func (Employee) TableName() string { return "employees" }

func (e *Employee) ToProto() *entity.Employee {
	return &entity.Employee{
		Id: e.ID, UserId: e.UserID, Department: e.Department, Status: e.Status, Position: e.Position,
		CreatedAt: timestamppb.New(e.CreatedAt), UpdatedAt: timestamppb.New(e.UpdatedAt),
	}
}

func NewEmployee(userID int64, department enum.UserEmployeeDepartment, status enum.UserEmployeeStatus, position string) (*Employee, error) {
	if userID <= 0 || enum.UserEmployeeDepartment_name[int32(department)] == "" || department == enum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_UNSPECIFIED || enum.UserEmployeeStatus_name[int32(status)] == "" || status == enum.UserEmployeeStatus_USER_PRESENCE_STATUS_UNSPECIFIED {
		return nil, utils.ErrInvalidUser
	}
	position = strings.TrimSpace(position)
	if position == "" || len(position) > 255 {
		return nil, utils.ErrInvalidUser
	}
	now := time.Now().UTC()
	return &Employee{UserID: userID, Department: department, Status: status, Position: position, CreatedAt: now, UpdatedAt: now}, nil
}
