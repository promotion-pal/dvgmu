package models

import "time"

// WorkDirection leaves reporting and registry ownership with the original service.
func (t Task) WorkDirection() int64 {
	if t.StageDirectionID != nil {
		return *t.StageDirectionID
	}
	if t.DirectionID != nil {
		return *t.DirectionID
	}
	return 0
}

type Task struct {
	StageDirectionID       *int64
	ExpectedQueueCode      *string `gorm:"-"`
	RegistrationStatusName string  `gorm:"-"`
	ExpectedConfidential   *bool   `gorm:"-"`
	Confidential           bool
	CertificateRoute       string    `gorm:"-"`
	ID                     int64     `gorm:"primaryKey;autoIncrement"`
	UUID                   string    `gorm:"type:uuid;not null;default:gen_random_uuid();uniqueIndex:tasks_uuid_key;index:tasks_author_created_uuid_idx,priority:3;index:tasks_queue_created_uuid_idx,priority:3;index:tasks_assignee_created_uuid_idx,priority:3"`
	Number                 string    `gorm:"type:text;not null;uniqueIndex:tasks_number_key"`
	Title                  string    `gorm:"type:varchar(150);not null"`
	Version                int64     `gorm:"not null;default:1"`
	CreatedAt              time.Time `gorm:"not null;index:tasks_author_created_uuid_idx,priority:2;index:tasks_queue_created_uuid_idx,priority:2;index:tasks_assignee_created_uuid_idx,priority:2"`
	UpdatedAt              time.Time `gorm:"not null"`

	DirectionID                  *int64
	Direction                    Direction `gorm:"constraint:fk_tasks_direction,OnDelete:RESTRICT"`
	ServiceID                    *int64
	Service                      Service `gorm:"constraint:fk_tasks_service,OnDelete:RESTRICT"`
	StatusID                     *int64
	Status                       Status `gorm:"constraint:fk_tasks_status,OnDelete:RESTRICT"`
	PriorityID                   *int64
	Priority                     Priority `gorm:"constraint:fk_tasks_priority,OnDelete:RESTRICT"`
	FormVersion                  *int64
	ServiceForm                  ServiceFormVersion `gorm:"foreignKey:ServiceID,FormVersion;references:ServiceID,Version;constraint:fk_tasks_service_form,OnDelete:RESTRICT"`
	RoomID                       string             `gorm:"type:varchar(128);not null;default:''"`
	RoomName                     string             `gorm:"type:text;not null;default:''"`
	RoomLocation                 string             `gorm:"type:text;not null;default:''"`
	Description                  string             `gorm:"type:text;not null;default:''"`
	AuthorID                     string             `gorm:"type:text;index:tasks_author_created_uuid_idx,priority:1"`
	AuthorDepartmentIDAtCreation string             `gorm:"type:text"`
	ExtraFields                  string             `gorm:"type:jsonb;not null;default:'{}'"`
	QueueID                      *string            `gorm:"type:text;index:tasks_queue_created_uuid_idx,priority:1"`
	AssigneeUUID                 *string            `gorm:"type:uuid;index:tasks_assignee_created_uuid_idx,priority:1"`
	ResultRating                 *int32             `gorm:"check:tasks_result_rating_check,result_rating BETWEEN 1 AND 5"`
	Result                       *string            `gorm:"type:text"`
	SLADueAt                     *time.Time
	CertificateReadyAt           *time.Time
	CertificateVersionID         *int64
	CertificateDeliveryMethod    *string
	ResultSubmittedAt            *time.Time
	FirstResponseAt              *time.Time
	CompletedAt                  *time.Time
	DisputeDueAt                 *time.Time
	DisputeReturnStatusID        *int64
	DisputeReturnStatus          Status       `gorm:"constraint:fk_tasks_dispute_return_status"`
	ReviewDueAt                  *time.Time   `gorm:"-"`
	RoutingOutcome               RouteOutcome `gorm:"type:text"`
}

type TaskNumberCounter struct {
	Year      int32 `gorm:"primaryKey;autoIncrement:false"`
	LastValue int64 `gorm:"not null"`
}

type TaskRegistrationKey struct {
	AuthorID    string `gorm:"type:text;primaryKey"`
	Key         string `gorm:"type:varchar(128);primaryKey"`
	Fingerprint string `gorm:"type:text;not null"`
	TaskID      *int64 `gorm:"index:task_registration_keys_task_id_idx"`
	Task        Task   `gorm:"constraint:fk_task_registration_keys_task,OnDelete:RESTRICT"`
}

type TaskEvent struct {
	ID        int64     `gorm:"primaryKey;autoIncrement;index:task_events_task_id_id_idx,priority:2"`
	TaskID    int64     `gorm:"not null;index:task_events_task_id_id_idx,priority:1"`
	Task      Task      `gorm:"constraint:fk_task_events_task,OnDelete:RESTRICT"`
	Kind      string    `gorm:"type:text;not null"`
	ActorID   *string   `gorm:"type:text"`
	Internal  bool      `gorm:"not null;default:false"`
	Data      string    `gorm:"type:jsonb;not null;default:'{}'"`
	CreatedAt time.Time `gorm:"not null"`
}

type TaskIntake struct {
	RegisteredBy string    `json:"registered_by"`
	Channel      string    `json:"channel"`
	ReceivedAt   time.Time `json:"received_at"`
}

type MyTaskHistoryEvent struct {
	RegisteredBy  *string
	IntakeChannel *string
	ReceivedAt    *time.Time
	Reason        *string
	Kind          string
	CreatedAt     time.Time
}
