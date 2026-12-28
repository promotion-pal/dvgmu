package models

import (
	"time"

	"dvgmu/mdm/internal/utils"
	entity "fesmu/contract/mdm/entity"
	enum "fesmu/contract/mdm/enum"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Employee struct {
	ID           int64                   `gorm:"primaryKey;autoIncrement"`
	UserID       int64                   `gorm:"not null;uniqueIndex"`
	PositionID   int64                   `gorm:"-"`
	Status       enum.UserEmployeeStatus `gorm:"not null"`
	Appointments []EmployeeAppointment   `gorm:"foreignKey:EmployeeID"`
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

func (Employee) TableName() string { return "employees" }

func (e *Employee) ToProto() *entity.Employee {
	out := &entity.Employee{Id: e.ID, UserId: e.UserID, Status: e.Status, CreatedAt: timestamppb.New(e.CreatedAt), UpdatedAt: timestamppb.New(e.UpdatedAt)}
	for i := range e.Appointments {
		out.Appointments = append(out.Appointments, e.Appointments[i].ToProto())
	}
	return out
}

func NewEmployee(userID, positionID int64, status enum.UserEmployeeStatus) (*Employee, error) {
	if userID <= 0 || positionID <= 0 || enum.UserEmployeeStatus_name[int32(status)] == "" || status == enum.UserEmployeeStatus_USER_PRESENCE_STATUS_UNSPECIFIED {
		return nil, utils.ErrInvalidUser
	}
	now := time.Now().UTC()
	return &Employee{UserID: userID, PositionID: positionID, Status: status, CreatedAt: now, UpdatedAt: now}, nil
}

type EmployeeDepartment struct {
	ID      int64            `gorm:"primaryKey;autoIncrement"`
	Name    string           `gorm:"size:160;not null;uniqueIndex"`
	Sectors []EmployeeSector `gorm:"foreignKey:DepartmentID"`
}

func (EmployeeDepartment) TableName() string { return "employee_departments" }
func (d *EmployeeDepartment) ToProto() *entity.EmployeeDepartment {
	out := &entity.EmployeeDepartment{Id: d.ID, Name: d.Name}
	for i := range d.Sectors {
		out.Sectors = append(out.Sectors, d.Sectors[i].ToProto())
	}
	return out
}

type EmployeeSector struct {
	ID           int64              `gorm:"primaryKey;autoIncrement"`
	DepartmentID int64              `gorm:"not null;uniqueIndex:idx_employee_sector"`
	Department   EmployeeDepartment `gorm:"foreignKey:DepartmentID"`
	Name         string             `gorm:"size:160;not null;uniqueIndex:idx_employee_sector"`
	Positions    []EmployeePosition `gorm:"foreignKey:SectorID"`
}

func (EmployeeSector) TableName() string { return "employee_sectors" }
func (s *EmployeeSector) ToProto() *entity.EmployeeSector {
	out := &entity.EmployeeSector{Id: s.ID, DepartmentId: s.DepartmentID, Name: s.Name}
	for i := range s.Positions {
		out.Positions = append(out.Positions, s.Positions[i].ToProto())
	}
	return out
}

type EmployeePosition struct {
	ID              int64          `gorm:"primaryKey;autoIncrement"`
	SectorID        int64          `gorm:"not null;uniqueIndex:idx_employee_position"`
	Name            string         `gorm:"size:255;not null;uniqueIndex:idx_employee_position"`
	PlannedWorkload float64        `gorm:"type:numeric(9,3);not null;default:0"`
	VacantWorkload  float64        `gorm:"type:numeric(9,3);not null;default:0"`
	FilledWorkload  float64        `gorm:"type:numeric(9,3);not null;default:0"`
	Sector          EmployeeSector `gorm:"foreignKey:SectorID"`
}

func (EmployeePosition) TableName() string { return "employee_positions" }
func (p *EmployeePosition) ToProto() *entity.EmployeePosition {
	return &entity.EmployeePosition{Id: p.ID, SectorId: p.SectorID, Name: p.Name, PlannedWorkload: p.PlannedWorkload, VacantWorkload: p.VacantWorkload, FilledWorkload: p.FilledWorkload}
}

type EmployeeAppointment struct {
	ID               int64            `gorm:"primaryKey;autoIncrement"`
	EmployeeID       int64            `gorm:"not null;index"`
	PositionID       int64            `gorm:"not null;index"`
	Position         EmployeePosition `gorm:"foreignKey:PositionID"`
	Workload         float64          `gorm:"type:numeric(9,3);not null;default:0"`
	EmploymentStatus string           `gorm:"size:160;not null;default:''"`
	SourceDetails    string           `gorm:"size:500;not null;default:''"`
	SourceRow        *int             `gorm:"uniqueIndex"`
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

type EmployeeDirectoryEntry struct {
	UserID        int64
	UUID          string
	FullName      string
	DepartmentIDs []int64
}

func (EmployeeAppointment) TableName() string { return "employee_appointments" }
func (a *EmployeeAppointment) ToProto() *entity.EmployeeAppointment {
	out := &entity.EmployeeAppointment{Id: a.ID, PositionId: a.PositionID, Workload: a.Workload, EmploymentStatus: a.EmploymentStatus, SourceDetails: a.SourceDetails}
	if a.SourceRow != nil {
		out.SourceRow = int32(*a.SourceRow)
	}
	return out
}
