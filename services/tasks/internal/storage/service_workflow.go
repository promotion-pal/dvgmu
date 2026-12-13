package storage

import (
	"context"
	"errors"
	"fmt"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrServiceWorkflowVersionConflict = errors.New("service workflow version changed")
	ErrServiceWorkflowReference       = errors.New("service workflow references an unavailable queue or status")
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
		if err := tx.Select("id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&entry, workflow.ServiceID).Error; err != nil {
			return err
		}
		current, err := readServiceWorkflow(tx, workflow.ServiceID)
		if err != nil {
			return err
		}
		if current.Version != expectedVersion {
			return ErrServiceWorkflowVersionConflict
		}
		if err := checkWorkflowReferences(tx, workflow.Stages); err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "service_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"version", "stages"}),
		}).Create(&workflow).Error
	})
}

func checkWorkflowReferences(tx *gorm.DB, stages []models.WorkflowStage) error {
	if len(stages) == 0 {
		return nil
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
	activeQueues, err := lockRouteQueues(tx, queues)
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
