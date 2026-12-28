package models

import "time"

// ServiceHandoff is a queue to visit after completing the preceding stage.
type ServiceHandoff struct {
	ServiceID int64   `gorm:"primaryKey;autoIncrement:false"`
	Position  int     `gorm:"primaryKey;autoIncrement:false;check:service_handoffs_position_check,position > 0"`
	QueueCode string  `gorm:"type:varchar(64);not null"`
	Service   Service `gorm:"constraint:fk_service_handoffs_service,OnDelete:CASCADE"`
	Queue     Queue   `gorm:"foreignKey:QueueCode;constraint:fk_service_handoffs_queue,OnDelete:RESTRICT"`
}

// TaskHandoff records the planned destination and the preceding stage's outcome.
type TaskHandoff struct {
	TaskID           int64  `gorm:"primaryKey;autoIncrement:false"`
	Position         int    `gorm:"primaryKey;autoIncrement:false;check:task_handoffs_position_check,position > 0"`
	QueueCode        string `gorm:"type:varchar(64);not null"`
	InitialStatusID  int64  `gorm:"not null"`
	AdvancedAt       *time.Time
	PreviousAssignee *string `gorm:"type:uuid"`
	StageResult      *string `gorm:"type:text"`
	Task             Task    `gorm:"constraint:fk_task_handoffs_task,OnDelete:CASCADE"`
	Queue            Queue   `gorm:"foreignKey:QueueCode;constraint:fk_task_handoffs_queue,OnDelete:RESTRICT"`
	InitialStatus    Status  `gorm:"constraint:fk_task_handoffs_initial_status,OnDelete:RESTRICT"`
}
