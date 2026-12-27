package models

import "time"

type TaskListItem struct {
	QueueCode          string
	WorkGroup          string
	ListUpdatedAt      time.Time
	Attention          int32
	ResultExcerpt      string
	Confidential       bool
	PriorityOrder      int64
	UUID               string
	Number             string
	Title              string
	CreatedAt          time.Time
	ServiceID          int64
	ServiceName        string
	StatusID           int64
	StatusName         string
	StatusColor        string
	PriorityID         int64
	PriorityName       string
	SLADueAt           *time.Time
	CertificateReadyAt *time.Time
	ResultSubmittedAt  *time.Time
	FirstResponseAt    *time.Time
	CompletedAt        *time.Time
	AssigneeUUID       *string
}

type TaskDetails struct {
	CertificateOrder        bool
	ResultPDFBytes          uint32 `gorm:"-"`
	HasResultPDF            bool   `gorm:"-"`
	HasAssignee             bool   `gorm:"-"`
	TaskListItem            `gorm:"embedded"`
	RoomID                  string
	RoomName                string
	RoomLocation            string
	Description             string
	DirectionID             int64
	UpdatedAt               time.Time
	Version                 int64
	FormVersion             int64
	ExtraFields             string
	FormSchema              *string
	Result                  *string
	ResultReturnReason      string
	DisputeDueAt            *time.Time
	ResultRating            *int32
	CanRateResult           bool
	RoutingOutcome          RouteOutcome
	CanStart                bool
	CanComplete             bool
	CanRequestClarification bool
	CanUpdatePriority       bool
	CanUpdateDeadline       bool
}

type TaskListCursor struct {
	ListUpdatedAt time.Time
	Attention     int32
	PriorityOrder *int64
	CreatedAt     time.Time
	UUID          string
}

type QueueTaskScope string

const (
	QueueTaskOpen       QueueTaskScope = "open"
	QueueTaskUnassigned QueueTaskScope = "unassigned"
	QueueTaskOverdue    QueueTaskScope = "overdue"
)

type TaskListFilter struct {
	AllQueues             bool
	QueueActive           *bool
	WorkGroup             string
	DueBefore             *time.Time
	OverdueOnly           bool
	Completed             *bool
	Search                string
	LatestFirst           bool
	ApplicantDepartmentID *string
	AssigneeIDs           []string // nil leaves assignees unrestricted. An empty slice matches nothing.
	PriorityFirst         bool
	DirectionID           *int64
	QueueScope            QueueTaskScope
	ServiceID             *int64
	StatusID              *int64
	PriorityID            *int64
	CreatedFrom           *time.Time
	CreatedBefore         *time.Time
}
