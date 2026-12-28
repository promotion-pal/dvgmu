package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrTaskReportRequired = errors.New("сначала автор должен отправить отчёт")

type TaskReports struct {
	Reports     []models.TaskReport
	CanSubmit   bool
	ReportStage bool
}

func latestTaskReport(tx *gorm.DB, taskID int64, stageCode string) (models.TaskReport, error) {
	var report models.TaskReport
	err := tx.Where("task_id = ? AND stage_code = ?", taskID, stageCode).Order("id DESC").Take(&report).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = nil
	}
	return report, err
}

func (s *TaskStorage) SubmitTaskReport(ctx context.Context, uuid, author, authorName string, version int64, files []models.TaskReportFile) (int64, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("uuid = ? AND author_id = ?", uuid, author).Take(&task).Error; err != nil {
			return err
		}
		if task.Version != version {
			return ErrTaskVersionConflict
		}
		var workflow models.TaskWorkflow
		if err := tx.Take(&workflow, task.ID).Error; err != nil {
			return err
		}
		stage, err := actionableWorkflowStage(tx, task, workflow)
		if err != nil {
			return err
		}
		if !stage.ReportRequired {
			return ErrTaskWorkflowUnavailable
		}
		previous, err := latestTaskReport(tx, task.ID, stage.Code)
		if err != nil {
			return err
		}
		if previous.ID != 0 && previous.ReturnReason == "" {
			return ErrTaskWorkflowUnavailable
		}
		now := time.Now().UTC()
		report := models.TaskReport{TaskID: task.ID, StageCode: stage.Code, AuthorID: author, AuthorName: authorName, CreatedAt: now, Files: files}
		if err := tx.Create(&report).Error; err != nil {
			return err
		}
		if err := tx.Model(&task).Updates(map[string]any{"version": version + 1, "updated_at": now}).Error; err != nil {
			return err
		}
		return tx.Create(&models.TaskEvent{TaskID: task.ID, Kind: "report_submitted", ActorID: &author, CreatedAt: now, Data: "{}"}).Error
	})
	return version + 1, err
}

// Employees can read reports only while assigned to the report stage and
// authorized to execute it. The author keeps access after completion.
func taskReportAccess(tx *gorm.DB, uuid, actor string) (models.Task, models.TaskWorkflow, models.WorkflowStage, error) {
	var task models.Task
	var workflow models.TaskWorkflow
	var stage models.WorkflowStage
	if err := tx.Where("uuid = ? AND (author_id = ? OR assignee_uuid = ?)", uuid, actor, actor).Take(&task).Error; err != nil {
		return task, workflow, stage, err
	}
	if err := tx.Take(&workflow, task.ID).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return task, workflow, stage, err
	}
	stage, _ = workflow.FindStage(workflow.StageCode)
	if actor != task.AuthorID && stage.ReportRequired {
		if task.QueueID == nil || *task.QueueID != stage.QueueCode {
			return task, workflow, stage, gorm.ErrRecordNotFound
		}
		if err := requireWorkflowExecutor(tx, task, actor, false); err != nil {
			return task, workflow, stage, err
		}
	}
	return task, workflow, stage, nil
}

func (s *TaskStorage) GetTaskReports(ctx context.Context, uuid, actor string) (TaskReports, error) {
	var result TaskReports
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		task, workflow, stage, err := taskReportAccess(tx, uuid, actor)
		if err != nil || !stage.ReportRequired {
			return err
		}
		result.ReportStage = true
		if err := tx.Where("task_id = ? AND stage_code = ?", task.ID, stage.Code).
			Preload("Files", func(q *gorm.DB) *gorm.DB { return q.Omit("content").Order("id") }).
			Order("id DESC").Find(&result.Reports).Error; err != nil {
			return err
		}
		if actor != task.AuthorID || (len(result.Reports) != 0 && result.Reports[0].ReturnReason == "") {
			return nil
		}
		_, err = actionableWorkflowStage(tx, task, workflow)
		result.CanSubmit = err == nil
		if errors.Is(err, ErrTaskWorkflowUnavailable) {
			return nil
		}
		return err
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return result, err
}

func (s *TaskStorage) DownloadTaskReportFile(ctx context.Context, uuid, actor string, fileID int64) (models.TaskReportFile, error) {
	var file models.TaskReportFile
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		task, _, stage, err := taskReportAccess(tx, uuid, actor)
		if err != nil {
			return err
		}
		if !stage.ReportRequired {
			return gorm.ErrRecordNotFound
		}
		return tx.Model(&file).Joins("JOIN task_reports ON task_reports.id = task_report_files.report_id").
			Where("task_report_files.id = ? AND task_reports.task_id = ? AND task_reports.stage_code = ?", fileID, task.ID, stage.Code).
			Take(&file).Error
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return file, err
}

func decideTaskReport(tx *gorm.DB, taskID int64, stage models.WorkflowStage, action models.WorkflowAction, reason string, now time.Time, event *models.TaskEvent) error {
	report, err := latestTaskReport(tx, taskID, stage.Code)
	if err != nil {
		return err
	}
	if !report.PendingReview() {
		return ErrTaskReportRequired
	}
	if action.ReturnReport {
		if reason == "" {
			return ErrTaskWorkflowComment
		}
		data, err := json.Marshal(map[string]string{"reason": reason})
		if err != nil {
			return err
		}
		event.Kind, event.Data = "report_returned", string(data)
		return tx.Model(&report).Update("return_reason", reason).Error
	}
	if action.CloseStatusID <= 0 {
		return ErrTaskWorkflowUnavailable
	}
	return tx.Model(&report).Update("accepted_at", now).Error
}
