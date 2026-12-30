package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrTaskWorkflowUnavailable = errors.New("действие недоступно на текущем этапе заявки")
	ErrTaskWorkflowComment     = errors.New("для этого действия нужен комментарий")
	ErrTaskWorkflowAccess      = errors.New("нет полномочий исполнителя по этому направлению")
	ErrTaskWorkflowFieldValue  = errors.New("для значения поля заявки не задан переход")
)

const noTaskWorkflow = `NOT EXISTS (SELECT 1 FROM task_workflows WHERE task_workflows.task_id = tasks.id)`

// Older definitions use the service clarification rule. Resolve it while
// registering the task so later edits cannot change the waiting status.
func snapshotWorkflowClarificationStatuses(tx *gorm.DB, workflow *models.ServiceWorkflow) error {
	var rule models.ServiceClarificationTransition
	for _, stage := range workflow.Stages {
		for i, action := range stage.Actions {
			if !action.RequestClarification {
				continue
			}
			if rule.ServiceID == 0 {
				err := tx.Take(&rule, workflow.ServiceID).Error
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return ErrClarificationUnavailable
				}
				if err != nil {
					return err
				}
			}
			if rule.FromStatusID != stage.StatusID {
				return ErrClarificationUnavailable
			}
			stage.Actions[i].RequestClarification = false
			stage.Actions[i].ClarificationStatusID = rule.WaitingStatusID
		}
	}
	return nil
}

type TaskWorkflowActions struct {
	Version   int64
	StageCode string
	StageName string
	Actions   []models.WorkflowAction
}

type TaskWorkflowResult struct {
	StageName   string     `json:"stage_name,omitempty"`
	Version     int64      `json:"version"`
	StageCode   string     `json:"stage_code"`
	StatusID    int64      `json:"status_id"`
	CompletedAt *time.Time `json:"completed_at,omitempty"`
}

type workflowReceipt struct {
	ExpectedVersion int64              `json:"expected_version"`
	ActionCode      string             `json:"action_code"`
	Comment         string             `json:"comment"`
	FromStageCode   string             `json:"from_stage_code"`
	Result          TaskWorkflowResult `json:"result"`
}

func (s *TaskStorage) GetWorkflowActions(ctx context.Context, uuid, actor string) (TaskWorkflowActions, error) {
	var actions TaskWorkflowActions
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		if err := tx.Where("uuid = ? AND assignee_uuid = ?", uuid, actor).Take(&task).Error; err != nil {
			return err
		}
		actions.Version = task.Version
		var workflow models.TaskWorkflow
		err := tx.Take(&workflow, task.ID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if err := requireWorkflowExecutor(tx, task, actor, false); err != nil {
			return err
		}
		actions.StageCode = workflow.StageCode
		stage, err := actionableWorkflowStage(tx, task, workflow)
		actions.StageName = stage.Name
		if errors.Is(err, ErrTaskWorkflowUnavailable) {
			return nil
		}
		if err != nil {
			return err
		}
		if stage.ReportRequired {
			report, err := latestTaskReport(tx, task.ID, stage.Code)
			if err != nil || !report.PendingReview() {
				return err
			}
		}
		actions.Actions = stage.Actions
		for i, a := range actions.Actions {
			if a.CloseStatusID > 0 && task.ServiceID != nil && a.IssueResultPDF == nil {
				issue, err := workflowIssuesPDF(tx, *task.ServiceID, stage.Code, a)
				if err != nil {
					return err
				}
				actions.Actions[i].IssueResultPDF = &issue
			}
		}
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return actions, err
}

func (s *TaskStorage) ExecuteWorkflowAction(ctx context.Context, uuid, actor, code, comment string, expectedVersion int64) (TaskWorkflowResult, error) {
	var result TaskWorkflowResult
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task models.Task
		// The receipt remains accessible to its actor after the action moves the task.
		receiptVersion := strconv.FormatInt(expectedVersion, 10)
		if err := tx.Select("id").Where(`uuid = ? AND (assignee_uuid = ? OR EXISTS (
			SELECT 1 FROM task_events receipt
			WHERE receipt.task_id = tasks.id AND receipt.kind = 'workflow_action'
				AND receipt.actor_id = ? AND receipt.data->>'expected_version' = ?
		))`, uuid, actor, actor, receiptVersion).Take(&task).Error; err != nil {
			return err
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Take(&task, task.ID).Error; err != nil {
			return err
		}
		if task.Confidential && (task.AssigneeUUID == nil || *task.AssigneeUUID != actor) {
			return ErrTaskWorkflowAccess
		}
		if task.Version != expectedVersion {
			previous, err := readWorkflowReceipt(tx, task.ID, actor, receiptVersion)
			if err != nil {
				return err
			}
			if previous.ActionCode != code || previous.Comment != comment {
				return ErrTaskVersionConflict
			}
			result = previous.Result
			return nil
		}
		if err := requireWorkflowExecutor(tx, task, actor, true); err != nil {
			return err
		}
		var workflow models.TaskWorkflow
		if err := tx.Take(&workflow, task.ID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTaskWorkflowUnavailable
			}
			return err
		}
		stage, err := actionableWorkflowStage(tx, task, workflow)
		if err != nil {
			return err
		}
		for _, action := range stage.Actions {
			if action.Code == code {
				if action.RequiresComment && comment == "" {
					return ErrTaskWorkflowComment
				}
				result, err = applyWorkflowAction(tx, task, workflow, action, actor, comment)
				if err != nil || action.CloseStatusID <= 0 {
					return err
				}
				return s.saveWorkflowResultPDF(ctx, tx, task, stage.Code, action)
			}
		}
		return ErrTaskWorkflowUnavailable
	})
	return result, err
}

func requireWorkflowExecutor(tx *gorm.DB, task models.Task, actor string, lock bool) error {
	if task.AssigneeUUID == nil || *task.AssigneeUUID != actor || task.DirectionID == nil {
		return ErrTaskWorkflowAccess
	}
	if ok, err := stageAllows(tx, task.ID, actor); err != nil {
		return err
	} else if !ok {
		return ErrTaskWorkflowAccess
	}
	err := directionGrant(tx, task.WorkDirection(), models.DirectionExecutor, actor, lock)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrTaskWorkflowAccess
	}
	return err
}

func actionableWorkflowStage(tx *gorm.DB, task models.Task, workflow models.TaskWorkflow) (models.WorkflowStage, error) {
	stage, ok := workflow.FindStage(workflow.StageCode)
	if !ok || task.CompletedAt != nil || task.ResultSubmittedAt != nil || task.StatusID == nil || *task.StatusID != stage.StatusID ||
		task.QueueID == nil || *task.QueueID != stage.QueueCode {
		return stage, ErrTaskWorkflowUnavailable
	}
	var available bool
	err := tx.Raw(`SELECT NOT EXISTS (
		SELECT 1 FROM task_clarifications WHERE task_id = ? AND answered_at IS NULL
	)`, task.ID).Scan(&available).Error
	if err != nil {
		return stage, err
	}
	if !available {
		return stage, ErrTaskWorkflowUnavailable
	}
	return stage, nil
}

func readWorkflowReceipt(tx *gorm.DB, taskID int64, actor, version string) (workflowReceipt, error) {
	var event models.TaskEvent
	err := tx.Select("data").Where("task_id = ? AND kind = 'workflow_action' AND actor_id = ? AND data->>'expected_version' = ?",
		taskID, actor, version).Take(&event).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return workflowReceipt{}, ErrTaskVersionConflict
	}
	if err != nil {
		return workflowReceipt{}, err
	}
	var receipt workflowReceipt
	err = json.Unmarshal([]byte(event.Data), &receipt)
	return receipt, err
}

func lockWorkflowStatus(tx *gorm.DB, id int64, terminal bool) error {
	var status models.Status
	err := tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).
		Where("active AND terminal = ?", terminal).Take(&status, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrServiceWorkflowReference
	}
	return err
}

func lockWorkflowStageDestination(tx *gorm.DB, stage models.WorkflowStage, owner **int64) error {
	if err := lockWorkflowStatus(tx, stage.StatusID, false); err != nil {
		return err
	}
	return lockStageQueue(tx, stage.QueueCode, owner)
}

func lockStageQueue(tx *gorm.DB, code string, owner **int64) error {
	var q models.Queue
	err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Where("code=? AND active AND direction_id IN (SELECT id FROM directions WHERE active)", code).Take(&q).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrServiceWorkflowReference
	}
	if err == nil {
		*owner = q.DirectionID
	}
	return err
}

func applyWorkflowAction(tx *gorm.DB, task models.Task, workflow models.TaskWorkflow, action models.WorkflowAction, actor, comment string) (TaskWorkflowResult, error) {
	nextStageCode := action.NextStageCode
	if branch := action.FieldTransition; branch != nil {
		var err error
		nextStageCode, err = workflowFieldDestination(task.ExtraFields, *branch)
		if err != nil {
			return TaskWorkflowResult{}, err
		}
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	fromStage := workflow.StageCode
	result := TaskWorkflowResult{Version: task.Version + 1, StageCode: fromStage}
	changes := map[string]any{
		"version": result.Version, "updated_at": now,
		"first_response_at": gorm.Expr("COALESCE(first_response_at, ?)", now),
	}
	event := models.TaskEvent{TaskID: task.ID, ActorID: &actor, CreatedAt: now, Data: "{}"}
	stage, _ := workflow.FindStage(fromStage)
	if stage.ReportRequired {
		if err := decideTaskReport(tx, task.ID, stage, action, comment, now, &event); err != nil {
			return result, err
		}
	}
	switch {
	case stage.ReportRequired && action.ReturnReport:
		result.StatusID, result.StageName = stage.StatusID, stage.Name
	case nextStageCode != "":
		next, ok := workflow.FindStage(nextStageCode)
		if !ok {
			return result, ErrTaskWorkflowUnavailable
		}
		if err := lockWorkflowStageDestination(tx, next, &task.StageDirectionID); err != nil {
			return result, err
		}
		if err := tx.Model(&workflow).Update("stage_code", next.Code).Error; err != nil {
			return result, err
		}
		result.StageCode, result.StatusID, result.StageName = next.Code, next.StatusID, next.Name
		changes["stage_direction_id"] = task.StageDirectionID
		changes["queue_id"], changes["assignee_uuid"] = next.QueueCode, nil
		data, err := json.Marshal(struct {
			FromQueueCode        string `json:"from_queue_code"`
			ToQueueCode          string `json:"to_queue_code"`
			PreviousAssigneeUUID string `json:"previous_assignee_uuid"`
		}{*task.QueueID, next.QueueCode, actor})
		if err != nil {
			return result, err
		}
		event.Kind, event.Data = "stage_advanced", string(data)
	case action.CloseStatusID > 0:
		if err := lockWorkflowStatus(tx, action.CloseStatusID, true); err != nil {
			return result, err
		}
		if action.ConfirmBooking != nil {
			if err := tx.Exec("UPDATE task_room_bookings SET confirmed=? WHERE task_id=?", *action.ConfirmBooking, task.ID).Error; err != nil {
				return result, err
			}
		}
		review, err := prepareResultReview(tx, task, action.CloseStatusID, now, true)
		if err != nil {
			return result, err
		}
		if review == nil {
			result.StatusID, result.CompletedAt = action.CloseStatusID, &now
			changes["completed_at"], event.Kind = now, "completed"
		} else {
			result.StatusID, event.Kind = review.WaitingStatusID, "result_submitted"
		}
		switch {
		case comment != "":
			changes["result"] = comment
		case action.ResultText != "":
			changes["result"] = action.ResultText
		default:
			changes["result"] = action.Name
		}
		changes["result_submitted_at"] = now
	case action.ClarificationStatusID > 0:
		if err := requestWorkflowClarification(tx, task, action.ClarificationStatusID, actor, comment, now); err != nil {
			return result, err
		}
		result.StatusID, event.Kind = action.ClarificationStatusID, "clarification_requested"
	default:
		return result, ErrTaskWorkflowUnavailable
	}
	changes["status_id"] = result.StatusID
	if err := tx.Model(&task).Updates(changes).Error; err != nil {
		return result, err
	}
	data, err := json.Marshal(workflowReceipt{
		ExpectedVersion: result.Version - 1, ActionCode: action.Code, Comment: comment,
		FromStageCode: fromStage, Result: result,
	})
	if err != nil {
		return result, err
	}
	receipt := models.TaskEvent{
		TaskID: task.ID, Kind: "workflow_action", ActorID: &actor, CreatedAt: now,
		Internal: true, Data: string(data),
	}
	return result, tx.Create(&[]models.TaskEvent{event, receipt}).Error
}

// Resolve against the server-side applicant profile once. Persist the actual
// queue in the task snapshot so access checks and returns use the same queue.
func resolveWorkflowEntry(tx *gorm.DB, task *models.Task, service models.Service, stages []models.WorkflowStage) (models.WorkflowStage, int64, error) {
	if !stages[0].RouteByDepartment {
		entry, err := workflowEntry(stages, task.ExtraFields)
		return entry, 0, err
	}
	// A missing match uses the service default. Never send an invalid or
	// ambiguous approval route to an unrelated triage queue.
	version, err := routeNewTask(tx, task, service.ID, service.DirectionID, true)
	if err != nil {
		return models.WorkflowStage{}, 0, err
	}
	stages[0].QueueCode = *task.QueueID
	stages[0].RouteByDepartment = false
	return stages[0], version, nil
}

func workflowEntry(stages []models.WorkflowStage, fields string) (models.WorkflowStage, error) {
	branch := stages[0].EntryByField
	if branch == nil {
		return stages[0], nil
	}
	code, err := workflowFieldDestination(fields, *branch)
	if err != nil {
		return models.WorkflowStage{}, err
	}
	for _, stage := range stages {
		if stage.Code == code {
			return stage, nil
		}
	}
	return models.WorkflowStage{}, ErrTaskWorkflowFieldValue
}

func workflowFieldDestination(extraFields string, branch models.WorkflowFieldTransition) (string, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(extraFields), &fields); err != nil {
		return "", fmt.Errorf("decode task fields: %w", err)
	}
	var value *string
	if raw, ok := fields[branch.FieldCode]; ok {
		if err := json.Unmarshal(raw, &value); err == nil && value != nil {
			if target := branch.NextStageByValue[*value]; target != "" {
				return target, nil
			}
		}
	}
	return "", fmt.Errorf("%w: %s", ErrTaskWorkflowFieldValue, branch.FieldCode)
}

func requestWorkflowClarification(tx *gorm.DB, task models.Task, waitingStatus int64, actor, question string, now time.Time) error {
	if err := lockTransitionStatuses(tx, *task.StatusID, waitingStatus, false); err != nil {
		return err
	}
	return tx.Create(&models.TaskClarification{
		TaskID: task.ID, FromStatusID: *task.StatusID, WaitingStatusID: waitingStatus,
		Question: question, RequestedBy: actor, RequestedAt: now,
	}).Error
}
