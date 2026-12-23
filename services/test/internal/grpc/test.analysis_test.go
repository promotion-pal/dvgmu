package grpc

import (
	"testing"

	"dvgmu/test/internal/domain/models"
)

func TestToProtoSessionQuestionAnswers(t *testing.T) {
	questions := []models.Question{{
		ID: 10, Prompt: "Question", Section: "Section", Position: 1,
		Options: []models.Option{
			{ID: 101, Text: "Correct", IsCorrect: true},
			{ID: 102, Text: "Distractor"},
		},
	}}
	attempt := models.Attempt{QuestionIDs: []int64{10}, Answers: []models.Answer{{QuestionID: 10, OptionID: 102}}}

	got := toProtoSessionQuestionAnswers(questions, attempt)
	if len(got) != 1 {
		t.Fatalf("got %d answers, want 1", len(got))
	}
	answer := got[0]
	if answer.QuestionId != 10 || answer.Prompt != "Question" || answer.Section != "Section" || answer.Position != 1 {
		t.Fatalf("unexpected question answer: %+v", answer)
	}
	if answer.Correct {
		t.Fatal("answer selecting a distractor was marked correct")
	}
	if len(answer.Options) != 2 || answer.Options[0].Selected || !answer.Options[0].Correct || !answer.Options[1].Selected || answer.Options[1].Correct {
		t.Fatalf("unexpected option states: %+v", answer.Options)
	}
}

func TestToProtoSessionQuestionAnalysisUsesCompletedAttempts(t *testing.T) {
	questions := []models.Question{{
		ID: 10, Prompt: "Question", Position: 1,
		Options: []models.Option{
			{ID: 101, Text: "Correct", IsCorrect: true},
			{ID: 102, Text: "Distractor"},
		},
	}}
	attempts := []models.Attempt{
		{Status: "completed", QuestionIDs: []int64{10}, Answers: []models.Answer{{QuestionID: 10, OptionID: 101}}},
		{Status: "completed", QuestionIDs: []int64{10}, Answers: []models.Answer{{QuestionID: 10, OptionID: 102}}},
		{Status: "in_progress", QuestionIDs: []int64{10}, Answers: []models.Answer{{QuestionID: 10, OptionID: 102}}},
	}

	got := toProtoSessionQuestionAnalysis(questions, attempts)
	if len(got) != 1 {
		t.Fatalf("got %d analyses, want 1", len(got))
	}
	analysis := got[0]
	if analysis.AttemptCount != 2 || analysis.CorrectCount != 1 || analysis.CorrectPercent != 50 {
		t.Fatalf("unexpected question metrics: %+v", analysis)
	}
	if len(analysis.Options) != 2 {
		t.Fatalf("got %d options, want 2", len(analysis.Options))
	}
	if analysis.Options[0].SelectedCount != 1 || analysis.Options[0].SelectedPercent != 50 || analysis.Options[1].SelectedCount != 1 || analysis.Options[1].SelectedPercent != 50 {
		t.Fatalf("unexpected option metrics: %+v", analysis.Options)
	}
}
