package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *TaskStorage) SetResultRenderer(render func(context.Context, *gorm.DB, models.Task) (int64, []byte, error)) {
	s.resultRenderer = render
}

func (s *TaskStorage) saveResultPDF(ctx context.Context, tx *gorm.DB, taskID int64) error {
	if s.resultRenderer == nil {
		return nil
	}
	var task models.Task
	if err := tx.Take(&task, taskID).Error; err != nil {
		return err
	}
	versionID, content, err := s.resultRenderer(ctx, tx, task)
	if err != nil || (versionID == 0 && len(content) == 0) {
		return err
	}
	return tx.Exec("INSERT INTO task_result_documents(task_id, version_id, content) VALUES(?, ?, ?)", task.ID, versionID, content).Error
}

func (s *TaskStorage) saveWorkflowResultPDF(ctx context.Context, tx *gorm.DB, task models.Task, stageCode string, action models.WorkflowAction) error {
	if s.resultRenderer == nil || task.ServiceID == nil {
		return nil
	}
	issuePDF, err := workflowIssuesPDF(tx, *task.ServiceID, stageCode, action)
	if err != nil || !issuePDF {
		return err
	}
	return s.saveResultPDF(ctx, tx, task.ID)
}

func workflowIssuesPDF(tx *gorm.DB, serviceID int64, stageCode string, action models.WorkflowAction) (bool, error) {
	issuePDF := action.IssueResultPDF
	if issuePDF == nil {
		// Older task snapshots have no issuance setting. Apply the current
		// setting only if the same action still closes into the same status.
		workflow, err := readServiceWorkflow(tx, serviceID)
		if err != nil {
			return false, err
		}
		for _, stage := range workflow.Stages {
			if stage.Code != stageCode {
				continue
			}
			for _, current := range stage.Actions {
				if current.Code == action.Code && current.CloseStatusID == action.CloseStatusID {
					issuePDF = current.IssueResultPDF
					break
				}
			}
			break
		}
	}
	return issuePDF != nil && *issuePDF, nil
}

func (s *TaskStorage) resultPDFQuery(ctx context.Context, actor, uuid string) *gorm.DB {
	return s.myTasksQuery(ctx, actor).
		Joins("JOIN task_result_documents doc ON doc.task_id = tasks.id").
		Where("tasks.uuid = ? AND tasks.author_id <> '' AND tasks.completed_at IS NOT NULL", uuid)
}

func (s *TaskStorage) MyResultPDF(ctx context.Context, actor, uuid string) ([]byte, error) {
	var doc struct{ Content []byte }
	err := s.resultPDFQuery(ctx, actor, uuid).Select("doc.content").Take(&doc).Error
	return doc.Content, err
}

func (s *TaskStorage) HasResultPDF(ctx context.Context, actor, uuid string) (bool, error) {
	size, err := s.ResultPDFSize(ctx, actor, uuid)
	return size > 0, err
}

func (s *TaskStorage) ResultPDFSize(ctx context.Context, actor, uuid string) (uint32, error) {
	var size uint32
	err := s.resultPDFQuery(ctx, actor, uuid).Select("COALESCE(MAX(octet_length(doc.content)),0)").Scan(&size).Error
	return size, err
}

// Preparation follows the same executor and stage checks as completion.
func (s *TaskStorage) WithDocumentTask(ctx context.Context, uuid, actor string, expected int64, fn func(*gorm.DB, models.Task) error) error {
	details, err := s.GetAssigned(ctx, actor, uuid)
	if err != nil {
		return err
	}
	if details.Version != expected {
		return ErrTaskVersionConflict
	}
	if !details.CanComplete {
		actions, err := s.GetWorkflowActions(ctx, uuid, actor)
		if err != nil {
			return err
		}
		allowed := false
		for _, a := range actions.Actions {
			if a.CloseStatusID > 0 && a.IssueResultPDF != nil && *a.IssueResultPDF {
				allowed = true
			}
		}
		if !allowed {
			return gorm.ErrRecordNotFound
		}
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("uuid=? AND "+assignedExecutor, uuid, actor).Where("completed_at IS NULL AND certificate_ready_at IS NULL").Take(&task).Error; err != nil {
			return err
		}
		if task.Version != expected {
			return ErrTaskVersionConflict
		}
		return fn(tx, task)
	})
}
