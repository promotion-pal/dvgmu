package models

import "time"

type ServiceResultReviewSettings struct {
	ServiceID            int64   `gorm:"primaryKey;autoIncrement:false"`
	WaitingStatusID      int64   `gorm:"not null"`
	ReviewTimeoutMinutes int32   `gorm:"not null"`
	ReviewerUUID         *string `gorm:"type:uuid"`
	Service              Service `gorm:"constraint:OnDelete:CASCADE"`
	WaitingStatus        Status
}

type TaskResultReview struct {
	TaskID          int64     `gorm:"primaryKey;autoIncrement:false;index:task_result_reviews_due_idx,priority:2;index:task_result_reviews_reviewer_due_idx,priority:3"`
	FromStatusID    int64     `gorm:"not null"`
	WaitingStatusID int64     `gorm:"not null"`
	FinalStatusID   int64     `gorm:"not null"`
	ReviewerUUID    string    `gorm:"type:uuid;not null;index:task_result_reviews_reviewer_due_idx,priority:1"`
	DueAt           time.Time `gorm:"not null;index:task_result_reviews_due_idx,priority:1;index:task_result_reviews_reviewer_due_idx,priority:2"`
	Task            Task
	FromStatus      Status
	WaitingStatus   Status
	FinalStatus     Status
}

type TaskResultReviewDetails struct {
	Result    string
	DueAt     time.Time
	CanDecide bool
	Version   int64
}

type TaskResultReviewCursor struct {
	DueAt  time.Time
	TaskID int64
}

type TaskResultReviewListItem struct {
	TaskResultReviewCursor `gorm:"embedded"`
	UUID                   string
	Number                 string
	Title                  string
}
