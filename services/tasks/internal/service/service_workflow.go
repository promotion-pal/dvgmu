package service

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"

	"dvgmu/tasks/internal/domain/models"
	"github.com/google/uuid"
)

var ErrInvalidServiceWorkflow = errors.New("invalid service workflow")

func (s *ServiceRoutesService) GetWorkflow(ctx context.Context, serviceID int64) (models.ServiceWorkflow, error) {
	if serviceID <= 0 {
		return models.ServiceWorkflow{}, fmt.Errorf("%w: service_id must be positive", ErrInvalidServiceWorkflow)
	}
	return s.storage.GetWorkflow(ctx, serviceID)
}

func (s *ServiceRoutesService) UpdateWorkflow(ctx context.Context, serviceID, expectedVersion int64, stages []models.WorkflowStage) (models.ServiceWorkflow, error) {
	if serviceID <= 0 || expectedVersion < 0 || expectedVersion == math.MaxInt64 {
		return models.ServiceWorkflow{}, fmt.Errorf("%w: provide a positive service_id and valid expected_version", ErrInvalidServiceWorkflow)
	}
	if err := validateWorkflowStages(stages); err != nil {
		return models.ServiceWorkflow{}, err
	}
	stages = normalizeWorkflow(stages)
	workflow := models.ServiceWorkflow{ServiceID: serviceID, Version: expectedVersion + 1, Stages: stages}
	return workflow, s.storage.ReplaceWorkflow(ctx, workflow, expectedVersion)
}

func normalizeWorkflow(stages []models.WorkflowStage) []models.WorkflowStage {
	stages = append([]models.WorkflowStage{}, stages...)
	issuePDF := false
	for i, stage := range stages {
		stages[i].Actions = slices.Clone(stage.Actions)
		for j, action := range stage.Actions {
			if action.CloseStatusID > 0 && action.IssueResultPDF == nil {
				stages[i].Actions[j].IssueResultPDF = &issuePDF
			}
		}
	}
	return stages
}

func validateWorkflowStages(stages []models.WorkflowStage) error {
	stageCodes := make(map[string]bool, len(stages))
	for i, stage := range stages {
		if !catalogCodePattern.MatchString(stage.Code) || !validCatalogName(strings.TrimSpace(stage.Name)) {
			return fmt.Errorf("%w: stage %q requires a valid code and name", ErrInvalidServiceWorkflow, stage.Code)
		}
		if stageCodes[stage.Code] {
			return fmt.Errorf("%w: duplicate stage %q", ErrInvalidServiceWorkflow, stage.Code)
		}
		if stage.RouteByDepartment && (i != 0 || stage.EntryByField != nil || stage.QueueCode != "") {
			return fmt.Errorf("%w: выбор очереди по подразделению доступен только на первом этапе без фиксированной очереди и выбора этапа по полю", ErrInvalidServiceWorkflow)
		}
		if (!stage.RouteByDepartment && !validQueueLookupCode(stage.QueueCode)) || stage.StatusID <= 0 {
			return fmt.Errorf("%w: stage %q requires a queue and status", ErrInvalidServiceWorkflow, stage.Code)
		}
		stageCodes[stage.Code] = true
	}
	for i, stage := range stages {
		for _, id := range stage.ExecutorUUIDs {
			u, err := uuid.Parse(id)
			if err != nil || u == uuid.Nil || u.String() != id {
				return fmt.Errorf("%w: invalid stage executor", ErrInvalidServiceWorkflow)
			}
		}
		for _, id := range stage.ExecutorGroupIDs {
			if id <= 0 {
				return fmt.Errorf("%w: invalid stage group", ErrInvalidServiceWorkflow)
			}
		}
		if b := stage.EntryByField; b != nil {
			if i != 0 || !catalogCodePattern.MatchString(b.FieldCode) || len(b.NextStageByValue) == 0 {
				return fmt.Errorf("%w: invalid entry field", ErrInvalidServiceWorkflow)
			}
			for _, target := range b.NextStageByValue {
				if !stageCodes[target] {
					return fmt.Errorf("%w: unknown initial stage", ErrInvalidServiceWorkflow)
				}
			}
		}
		actionCodes := make(map[string]bool, len(stage.Actions))
		hasReportReturn := false
		for _, action := range stage.Actions {
			if action.ConfirmBooking != nil && action.CloseStatusID <= 0 {
				return fmt.Errorf("%w: решение по брони доступно только при закрытии заявки", ErrInvalidServiceWorkflow)
			}
			if action.IssueResultPDF != nil && *action.IssueResultPDF && action.CloseStatusID <= 0 {
				return fmt.Errorf("%w: выдача PDF доступна только при закрытии заявки", ErrInvalidServiceWorkflow)
			}
			if action.ResultText != "" && (action.CloseStatusID <= 0 || !validCatalogName(strings.TrimSpace(action.ResultText))) {
				return fmt.Errorf("%w: invalid closing result text", ErrInvalidServiceWorkflow)
			}
			if !catalogCodePattern.MatchString(action.Code) || !validCatalogName(strings.TrimSpace(action.Name)) {
				return fmt.Errorf("%w: action %q in stage %q requires a valid code and name", ErrInvalidServiceWorkflow, action.Code, stage.Code)
			}
			if actionCodes[action.Code] {
				return fmt.Errorf("%w: duplicate action %q in stage %q", ErrInvalidServiceWorkflow, action.Code, stage.Code)
			}
			actionCodes[action.Code] = true
			if stage.ReportRequired {
				if action.NextStageCode != "" || action.FieldTransition != nil || action.RequestClarification || action.ClarificationStatusID != 0 {
					return fmt.Errorf("%w: этап отчёта поддерживает только принятие и возврат отчёта", ErrInvalidServiceWorkflow)
				}
				if action.ReturnReport && action.CloseStatusID == 0 && action.RequiresComment {
					hasReportReturn = true
					continue
				}
				if action.CloseStatusID <= 0 {
					return fmt.Errorf("%w: для возврата отчёта нужна причина", ErrInvalidServiceWorkflow)
				}
			}
			if action.ReturnReport {
				return fmt.Errorf("%w: возврат отчёта доступен только на этапе отчёта", ErrInvalidServiceWorkflow)
			}
			if branch := action.FieldTransition; branch != nil {
				if action.NextStageCode != "" || action.CloseStatusID != 0 || action.RequestClarification || action.ClarificationStatusID != 0 {
					return fmt.Errorf("%w: action %q in stage %q requires one valid transition", ErrInvalidServiceWorkflow, action.Code, stage.Code)
				}
				if !catalogCodePattern.MatchString(branch.FieldCode) || len(branch.NextStageByValue) == 0 {
					return fmt.Errorf("%w: action %q in stage %q requires a field code and at least one branch", ErrInvalidServiceWorkflow, action.Code, stage.Code)
				}
				for _, value := range slices.Sorted(maps.Keys(branch.NextStageByValue)) {
					target := branch.NextStageByValue[value]
					if !catalogCodePattern.MatchString(value) || !stageCodes[target] {
						return fmt.Errorf("%w: action %q in stage %q has an invalid option %q or stage %q", ErrInvalidServiceWorkflow, action.Code, stage.Code, value, target)
					}
				}
				continue
			}
			switch {
			case action.NextStageCode != "" && action.CloseStatusID == 0 && !action.RequestClarification && action.ClarificationStatusID == 0:
				if !stageCodes[action.NextStageCode] {
					return fmt.Errorf("%w: action %q in stage %q points to unknown stage %q", ErrInvalidServiceWorkflow, action.Code, stage.Code, action.NextStageCode)
				}
			case action.NextStageCode == "" && action.CloseStatusID > 0 && !action.RequestClarification && action.ClarificationStatusID == 0:
			case action.NextStageCode == "" && action.CloseStatusID == 0 &&
				((action.RequestClarification && action.ClarificationStatusID == 0) ||
					(!action.RequestClarification && action.ClarificationStatusID > 0 && action.ClarificationStatusID != stage.StatusID)):
				if !action.RequiresComment {
					return fmt.Errorf("%w: clarification action %q in stage %q requires a comment", ErrInvalidServiceWorkflow, action.Code, stage.Code)
				}
			default:
				return fmt.Errorf("%w: action %q in stage %q requires one valid transition", ErrInvalidServiceWorkflow, action.Code, stage.Code)
			}
		}
		if stage.ReportRequired && !hasReportReturn {
			return fmt.Errorf("%w: добавьте действие «Вернуть отчёт»", ErrInvalidServiceWorkflow)
		}
	}
	return validateWorkflowCompletion(stages)
}

func validateWorkflowCompletion(stages []models.WorkflowStage) error {
	previous := make(map[string][]string)
	var pending []string
	for _, stage := range stages {
		for _, action := range stage.Actions {
			switch {
			case action.CloseStatusID > 0:
				pending = append(pending, stage.Code)
			case action.NextStageCode != "":
				previous[action.NextStageCode] = append(previous[action.NextStageCode], stage.Code)
			case action.FieldTransition != nil:
				for _, next := range action.FieldTransition.NextStageByValue {
					previous[next] = append(previous[next], stage.Code)
				}
			}
		}
	}
	canClose := make(map[string]bool)
	for len(pending) > 0 {
		code := pending[0]
		pending = pending[1:]
		if !canClose[code] {
			canClose[code] = true
			pending = append(pending, previous[code]...)
		}
	}
	for _, stage := range stages {
		if !canClose[stage.Code] {
			return fmt.Errorf("%w: stage %q has no path to completion", ErrInvalidServiceWorkflow, stage.Code)
		}
	}
	return nil
}
