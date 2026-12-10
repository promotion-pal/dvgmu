package models

import "time"

type TaskSLASummaryFilter struct {
	ApplicantDepartmentID *string
	AssigneeIDs           []string // nil leaves assignees unrestricted. An empty slice matches nothing.
	ServiceID             *int64
	DirectionID           *int64
	StatusID              *int64
	PriorityID            *int64
	CreatedFrom           *time.Time
	CreatedBefore         *time.Time
}

type TaskQueueSummary struct {
	QueueCode  string
	QueueName  string
	Open       int64
	Unassigned int64
	Overdue    int64
}

type TaskSLASummary struct {
	Assignees                   []TaskAssigneeSummary `gorm:"-"`
	Queues                      []TaskQueueSummary    `gorm:"-"`
	Activity                    []TaskActivityPeriod  `gorm:"-"`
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

type TaskActivityPeriod struct {
	Date        string
	Received    int64
	Completed   int64
	RatingOne   int64
	RatingTwo   int64
	RatingThree int64
	RatingFour  int64
	RatingFive  int64
	Returns     int64
	Disputes    int64
}

func (filter TaskSLASummaryFilter) ActivityInterval() string {
	if filter.CreatedFrom == nil || filter.CreatedBefore == nil {
		return "month"
	}
	days := filter.CreatedBefore.Sub(*filter.CreatedFrom).Hours() / 24
	switch {
	case days <= 31:
		return "day"
	case days <= 120:
		return "week"
	case days <= 1096:
		return "month"
	default:
		return "year"
	}
}

type TaskAssigneeSummary struct {
	AssigneeID        string
	Open              int64
	Completed         int64
	CompletionSeconds float64
	CompletedWithSLA  int64
	CompletedOnTime   int64
	Ratings           int64
	RatingSum         int64
}
