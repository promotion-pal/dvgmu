package storage

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"

	"dvgmu/tasks/internal/domain/models"
	"fesmu/contract/tasks/entity"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrServiceWorkflowVersionConflict = errors.New("service workflow version changed")
	ErrServiceWorkflowReference       = errors.New("service workflow references an unavailable queue or status")
	ErrServiceWorkflowFormReference   = errors.New("service workflow references an unavailable form field or option")
)

func (s *ServiceRoutesStorage) GetWorkflow(ctx context.Context, serviceID int64) (models.ServiceWorkflow, error) {
	return readServiceWorkflow(s.db.WithContext(ctx), serviceID)
}

func readServiceWorkflow(db *gorm.DB, serviceID int64) (models.ServiceWorkflow, error) {
	var workflow models.ServiceWorkflow
	err := db.Table("services").
		Select("services.id AS service_id, COALESCE(workflow.version, 0) AS version, COALESCE(workflow.stages, '[]'::jsonb) AS stages").
		Joins("LEFT JOIN service_workflows AS workflow ON workflow.service_id = services.id").
		Where("services.id = ?", serviceID).Take(&workflow).Error
	return workflow, err
}

func (s *ServiceRoutesStorage) ReplaceWorkflow(ctx context.Context, workflow models.ServiceWorkflow, expectedVersion int64) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var entry models.Service
		if err := tx.Select("id", "certificate_journal").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&entry, workflow.ServiceID).Error; err != nil {
			return err
		}
		if entry.CertificateJournal && len(workflow.Stages) > 0 {
			return ErrJournalOptions
		}
		current, err := readServiceWorkflow(tx, workflow.ServiceID)
		if err != nil {
			return err
		}
		if current.Version != expectedVersion {
			return ErrServiceWorkflowVersionConflict
		}
		if err := checkWorkflowFormReferences(tx, workflow); err != nil {
			return err
		}
		if err := checkWorkflowReferences(tx, workflow); err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "service_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"version", "stages"}),
		}).Create(&workflow).Error
	})
}

func checkEntryAfterFormChange(tx *gorm.DB, id int64) error {
	workflow, err := readServiceWorkflow(tx, id)
	if err != nil {
		return err
	}
	return checkWorkflowFormReferences(tx, workflow)
}

func checkWorkflowFormReferences(tx *gorm.DB, workflow models.ServiceWorkflow) error {
	var branches []*models.WorkflowFieldTransition
	for _, stage := range workflow.Stages {
		if stage.EntryByField != nil {
			branches = append(branches, stage.EntryByField)
		}
		for _, action := range stage.Actions {
			if action.FieldTransition != nil {
				branches = append(branches, action.FieldTransition)
			}
		}
	}
	booking, err := bookingRoute(workflow.Stages)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrServiceWorkflowFormReference, err)
	}
	if len(branches) == 0 && !booking {
		return nil
	}
	form, err := readServiceForm(tx, workflow.ServiceID)
	if err != nil {
		return err
	}
	var schema entity.ServiceFormSchema
	if err := protojson.Unmarshal([]byte(form.Schema), &schema); err != nil {
		return fmt.Errorf("decode stored form schema: %w", err)
	}
	if err := ResolveBooking(&schema, booking); err != nil {
		return fmt.Errorf("%w: %v", ErrServiceWorkflowFormReference, err)
	}
	choices := make(map[string]map[string]bool)
	for _, field := range schema.Fields {
		if field.GetType() == entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE {
			options := make(map[string]bool)
			for _, option := range field.GetChoice().GetOptions() {
				options[option.GetCode()] = true
			}
			choices[field.GetCode()] = options
			if b := workflow.Stages[0].EntryByField; b != nil && b.FieldCode == field.Code && (!field.GetRequired() || len(options) != len(b.NextStageByValue)) {
				return fmt.Errorf("%w: entry field must be required and cover every option", ErrServiceWorkflowFormReference)
			}
		}
	}
	for _, branch := range branches {
		options, ok := choices[branch.FieldCode]
		if !ok {
			return fmt.Errorf("%w: %q must be a single-choice field", ErrServiceWorkflowFormReference, branch.FieldCode)
		}
		for _, value := range slices.Sorted(maps.Keys(branch.NextStageByValue)) {
			if !options[value] {
				return fmt.Errorf("%w: %q is not an option of field %q", ErrServiceWorkflowFormReference, value, branch.FieldCode)
			}
		}
	}
	return nil
}

func checkWorkflowReferences(tx *gorm.DB, workflow models.ServiceWorkflow) error {
	stages := workflow.Stages
	if len(stages) == 0 {
		return nil
	}
	if stages[0].RouteByDepartment {
		routes, err := readServiceRoutes(tx, workflow.ServiceID)
		if err != nil {
			return err
		}
		if err = checkDepartmentRoutes(routes); err != nil {
			return err
		}
		stages = slices.Clone(stages)
		stages[0].QueueCode = routes.Resolve("").QueueID
	}
	queues := make([]string, 0, len(stages))
	statusIDs := make([]int64, 0, len(stages))
	for _, stage := range stages {
		queues = append(queues, stage.QueueCode)
		statusIDs = append(statusIDs, stage.StatusID)
		for _, action := range stage.Actions {
			if action.CloseStatusID != 0 {
				statusIDs = append(statusIDs, action.CloseStatusID)
			}
			if action.ClarificationStatusID != 0 {
				statusIDs = append(statusIDs, action.ClarificationStatusID)
			}
		}
	}
	var statuses []models.Status
	if err := tx.Select("id", "terminal").Clauses(clause.Locking{Strength: "SHARE"}).
		Where("id IN ? AND active", statusIDs).Order("id").Find(&statuses).Error; err != nil {
		return err
	}
	byID := make(map[int64]models.Status, len(statuses))
	for _, status := range statuses {
		byID[status.ID] = status
	}
	activeQueues, err := lockRouteQueues(tx, queues, 0)
	if err != nil {
		return err
	}
	for _, stage := range stages {
		if !activeQueues[stage.QueueCode] {
			return fmt.Errorf("%w: queue %q must exist and be active", ErrServiceWorkflowReference, stage.QueueCode)
		}
		if status, ok := byID[stage.StatusID]; !ok || status.Terminal {
			return fmt.Errorf("%w: stage status %d must be active and nonterminal", ErrServiceWorkflowReference, stage.StatusID)
		}
		for _, action := range stage.Actions {
			if action.CloseStatusID != 0 {
				if status, ok := byID[action.CloseStatusID]; !ok || !status.Terminal {
					return fmt.Errorf("%w: close status %d must be active and terminal", ErrServiceWorkflowReference, action.CloseStatusID)
				}
			}
			if action.ClarificationStatusID != 0 {
				if status, ok := byID[action.ClarificationStatusID]; !ok || status.Terminal {
					return fmt.Errorf("%w: clarification status %d must be active and nonterminal", ErrServiceWorkflowReference, action.ClarificationStatusID)
				}
			}
		}
	}
	return nil
}
