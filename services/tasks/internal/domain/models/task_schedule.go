package models

import "time"

type TaskScheduleHistoryData struct {
	PreviousPriorityID *int64     `json:"previous_priority_id,omitempty"`
	PriorityID         *int64     `json:"priority_id,omitempty"`
	PreviousDueAt      *time.Time `json:"previous_due_at,omitempty"`
	DueAt              *time.Time `json:"due_at,omitempty"`
}
