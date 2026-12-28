package models

import "gorm.io/gorm"

type Cycle struct {
	ID         string
	WorkloadID string
	Revision   int32
	Schedule   CycleSchedule  `gorm:"serializer:json;type:jsonb"`
	Resources  CycleResources `gorm:"serializer:json;type:jsonb"`
	Confirmed  bool
	DeletedAt  gorm.DeletedAt
}

type CycleWorkload struct {
	WorkloadID string `gorm:"primaryKey"`
	CycleID    string
}

type CycleSchedule struct {
	FixedDurationMinutes int32 `json:",omitempty"`
	Date                 string
	StartMinute          int32
	HoursPerDay          int32
	Overrides            map[string]CycleTiming
	Dates                []string
}

type CycleTiming struct {
	StartMinute *int32
	Hours       *int32
}

type CycleResources struct {
	InstructorID string
	RoomIDs      []string
	Overrides    map[string]CycleResourceOverride
}

type CycleResourceOverride struct {
	InstructorID *string
	RoomIDs      *[]string
}
