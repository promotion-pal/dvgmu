package models

import (
	"time"

	scheduleenum "fesmu/contract/schedula/enum"
)

type EventFeedback struct {
	ID                   int64
	EventID              string
	StudentID            string
	EventDate            time.Time
	EventTitle           string
	EventStartMinute     int32
	EventDurationMinutes int32
	Groups               []string `gorm:"serializer:json;type:jsonb"`
	InstructorID         string
	Rating               int32
	ComplaintReason      scheduleenum.FeedbackComplaintReason
	Comment              string
	CreatedAt            time.Time
}

func (EventFeedback) TableName() string { return "event_feedback" }
