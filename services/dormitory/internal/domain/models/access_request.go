package models

import "time"

const (
	AccessRequestPending   = "pending"
	AccessRequestApproving = "approving"
	AccessRequestApproved  = "approved"
	AccessRequestRejected  = "rejected"
	AccessRequestFailed    = "failed"
)

type AccessRequest struct {
	ID              int64  `gorm:"primaryKey;autoIncrement"`
	UserID          int64  `gorm:"not null;index:dormitory_access_requests_status_requested_idx,priority:3"`
	GroupID         int64  `gorm:"not null"`
	GroupName       string `gorm:"type:text;not null"`
	Reason          string `gorm:"type:text;not null"`
	Status          string `gorm:"type:text;not null;default:pending"`
	DecisionComment string `gorm:"type:text;not null;default:''"`
	ReviewerUserID  *int64
	RequestedAt     time.Time `gorm:"not null;autoCreateTime"`
	ReviewedAt      *time.Time
	UpdatedAt       time.Time `gorm:"not null;autoUpdateTime"`
}

func (AccessRequest) TableName() string { return "dormitory_access_requests" }

type AccessRequestEvent struct {
	ID          int64     `gorm:"primaryKey;autoIncrement"`
	RequestID   int64     `gorm:"not null;index:dormitory_access_request_events_request_idx,priority:1"`
	ActorUserID int64     `gorm:"not null"`
	Action      string    `gorm:"type:text;not null"`
	Comment     string    `gorm:"type:text;not null;default:''"`
	CreatedAt   time.Time `gorm:"not null;autoCreateTime"`
}

func (AccessRequestEvent) TableName() string { return "dormitory_access_request_events" }
