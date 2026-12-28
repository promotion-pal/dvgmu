package models

import "time"

type ServiceClarificationTransition struct {
	ServiceID       int64   `gorm:"primaryKey;autoIncrement:false"`
	FromStatusID    int64   `gorm:"not null"`
	WaitingStatusID int64   `gorm:"not null"`
	Service         Service `gorm:"constraint:OnDelete:CASCADE"`
	FromStatus      Status
	WaitingStatus   Status
}

type TaskClarification struct {
	ID              int64     `gorm:"primaryKey;autoIncrement;index:task_clarifications_task_id_id_idx,priority:2"`
	TaskID          int64     `gorm:"not null;index:task_clarifications_task_id_id_idx,priority:1;uniqueIndex:task_clarifications_pending_idx,where:answered_at IS NULL"`
	FromStatusID    int64     `gorm:"not null"`
	WaitingStatusID int64     `gorm:"not null"`
	Question        string    `gorm:"type:text;not null"`
	RequestedBy     string    `gorm:"type:text;not null"`
	RequestedAt     time.Time `gorm:"not null"`
	Answer          *string   `gorm:"type:text"`
	AnsweredBy      *string   `gorm:"type:text"`
	AnsweredAt      *time.Time
	Task            Task
	FromStatus      Status
	WaitingStatus   Status
}
