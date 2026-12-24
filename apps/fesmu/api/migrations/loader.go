package main

import (
	"fmt"
	"io"
	"os"
	"time"

	"ariga.io/atlas-provider-gorm/gormschema"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/modules/examv2"
	"dvgmu/api/internal/modules/library"
	"dvgmu/api/internal/modules/purchase"
	"dvgmu/api/internal/modules/purchasev3"
)

type archivedInfrastructure struct {
	ID          int64  `gorm:"primaryKey;autoIncrement"`
	Title       string `gorm:"size:255;not null"`
	Description string `gorm:"size:1024"`
	Floor       int32
	Room        int32
	Location    int16
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func (archivedInfrastructure) TableName() string { return "infrastructures" }

type roomLink struct {
	LegacyID int64  `gorm:"primaryKey;autoIncrement:false"`
	RoomID   string `gorm:"unique;not null"`
	Source   string `gorm:"type:jsonb;not null"`
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintf(os.Stderr, "service name argument is required\n")
		os.Exit(1)
	}

	service := os.Args[1]
	var stmts string
	var err error

	switch service {
	case "infrastructure":
		stmts, err = gormschema.New("postgres").Load(
			&models.Inventory{},
			&models.PortalPreference{},
			&archivedInfrastructure{},
			&roomLink{},
			&models.Schedule{},
			&models.ScheduleCollect{},
			&models.Hall{},
			&models.HallBooking{},
			&models.ComputerClassSession{},
			&models.VaccinationDay{},
			&models.VaccinationSlot{},
			&models.VaccinationSignup{},
		)
	case "test":
		stmts, err = gormschema.New("postgres").Load(
			&models.Test{},
			&models.TestQuestion{},
			&models.TestAnswer{},
			&models.TestV2Answer{},
			&models.TestSession{},
			&models.TestAttempt{},
			&models.TestImage{},
			&models.ExamAssignment{},
			&models.ExamParticipation{},
			&examv2.BankRecord{},
			&examv2.VariantRecord{},
		)
	case "purchase":
		stmts, err = gormschema.New("postgres").Load(append(purchase.Tables(), purchasev3.Tables()...)...)
	case "library":
		stmts, err = gormschema.New("postgres").Load(library.Tables()...)
	default:
		fmt.Fprintf(os.Stderr, "unknown service: %s\n", service)
		os.Exit(1)
	}

	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load gorm schema for %s: %v\n", service, err)
		os.Exit(1)
	}

	io.WriteString(os.Stdout, stmts)
}
