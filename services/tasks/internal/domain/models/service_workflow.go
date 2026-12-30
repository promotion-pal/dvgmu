package models

type WorkflowAction struct {
	ConfirmBooking        *bool                    `json:"confirm_booking,omitempty"`
	IssueResultPDF        *bool                    `json:"issue_result_pdf,omitempty"`
	ReturnReport          bool                     `json:"return_report,omitempty"`
	ResultText            string                   `json:"result_text,omitempty"`
	Code                  string                   `json:"code"`
	Name                  string                   `json:"name"`
	RequiresComment       bool                     `json:"requires_comment"`
	NextStageCode         string                   `json:"next_stage_code,omitempty"`
	CloseStatusID         int64                    `json:"close_status_id,omitempty"`
	RequestClarification  bool                     `json:"request_clarification,omitempty"`
	ClarificationStatusID int64                    `json:"clarification_status_id,omitempty"`
	FieldTransition       *WorkflowFieldTransition `json:"field_transition,omitempty"`
}

type WorkflowFieldTransition struct {
	FieldCode        string            `json:"field_code"`
	NextStageByValue map[string]string `json:"next_stage_by_value"`
}

type WorkflowStage struct {
	RouteByDepartment bool                     `json:"route_by_department,omitempty"`
	ReportRequired    bool                     `json:"report_required,omitempty"`
	ExecutorUUIDs     []string                 `json:"executor_uuids,omitempty"`
	ExecutorGroupIDs  []int64                  `json:"executor_group_ids,omitempty"`
	EntryByField      *WorkflowFieldTransition `json:"entry_by_field,omitempty"`
	Code              string                   `json:"code"`
	Name              string                   `json:"name"`
	QueueCode         string                   `json:"queue_code"`
	StatusID          int64                    `json:"status_id"`
	Actions           []WorkflowAction         `json:"actions"`
}

type ServiceWorkflow struct {
	ServiceID int64           `gorm:"primaryKey;autoIncrement:false"`
	Service   Service         `gorm:"constraint:fk_service_workflows_service,OnDelete:CASCADE"`
	Version   int64           `gorm:"not null;check:service_workflows_version_check,version > 0"`
	Stages    []WorkflowStage `gorm:"type:jsonb;serializer:json;not null"`
}

type TaskWorkflow struct {
	TaskID          int64           `gorm:"primaryKey;autoIncrement:false"`
	Task            Task            `gorm:"constraint:fk_task_workflows_task,OnDelete:CASCADE"`
	WorkflowVersion int64           `gorm:"not null"`
	StageCode       string          `gorm:"type:varchar(64);not null"`
	Stages          []WorkflowStage `gorm:"type:jsonb;serializer:json;not null"`
}

func (w TaskWorkflow) FindStage(code string) (WorkflowStage, bool) {
	for _, stage := range w.Stages {
		if stage.Code == code {
			return stage, true
		}
	}
	return WorkflowStage{}, false
}
