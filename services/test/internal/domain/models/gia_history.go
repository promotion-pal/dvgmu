package models

import "time"

// GiaResultHistory is the minimal completed result used in a GIA statement.
type GiaResultHistory struct {
	UserID       int64
	ResultAt     time.Time
	CorrectCount int32
	TotalCount   int32
	ScorePercent float64
}
