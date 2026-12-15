package service

import (
	"errors"
	"testing"

	"dvgmu/tasks/internal/domain/models"
)

func TestWorkflowCompletion(t *testing.T) {
	stage := func(code string, actions ...models.WorkflowAction) models.WorkflowStage {
		return models.WorkflowStage{Code: code, Name: code, QueueCode: "queue", StatusID: 1, Actions: actions}
	}
	next := func(code string) models.WorkflowAction {
		return models.WorkflowAction{Code: "next", Name: "Next", NextStageCode: code}
	}
	closeAction := models.WorkflowAction{Code: "close", Name: "Close", CloseStatusID: 2}
	branch := models.WorkflowAction{Code: "choose", Name: "Choose", FieldTransition: &models.WorkflowFieldTransition{FieldCode: "kind", NextStageByValue: map[string]string{"paper": "second"}}}
	for _, tc := range []struct {
		name    string
		stages  []models.WorkflowStage
		invalid bool
	}{
		{"disabled", nil, false},
		{"empty stage", []models.WorkflowStage{stage("first")}, true},
		{"dead end", []models.WorkflowStage{stage("first", closeAction, branch), stage("second", next("second"))}, true},
		{"cycle", []models.WorkflowStage{stage("first", next("second")), stage("second", next("first"))}, true},
		{"cycle with exit", []models.WorkflowStage{stage("first", branch), stage("second", next("first"), closeAction)}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := validateWorkflowStages(tc.stages)
			if (tc.invalid && !errors.Is(err, ErrInvalidServiceWorkflow)) || (!tc.invalid && err != nil) {
				t.Fatalf("invalid = %v, got %v", tc.invalid, err)
			}
		})
	}
}
