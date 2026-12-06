package models

import "time"

type TaskSLASummaryFilter struct {
	ServiceID     *int64
	CreatedFrom   *time.Time
	CreatedBefore *time.Time
}

type TaskSLASummary struct {
	TotalTasks                  int64
	OpenInTime                  int64
	OpenOverdue                 int64
	CompletedInTime             int64
	CompletedLate               int64
	WithoutDeadline             int64
	CompletedWithoutDeadline    int64
	WithFirstResponse           int64
	WithoutFirstResponse        int64
	AverageFirstResponseSeconds *float64
}
