package models

import "time"

type Registration struct {
	ID        int64     `gorm:"primaryKey;autoIncrement"`
	UserID    int64     `gorm:"not null;index"`
	DutyDate  time.Time `gorm:"type:date;not null"`
	CreatedAt time.Time `gorm:"not null"`
	UpdatedAt time.Time `gorm:"not null"`
}

func (Registration) TableName() string { return "dormitory_registrations" }
