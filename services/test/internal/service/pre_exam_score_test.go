package service

import (
	"math"
	"testing"

	"dvgmu/test/internal/domain/models"
)

func TestNormalizePreExamScores(t *testing.T) {
	attempts := []models.Attempt{
		{Status: "completed", CorrectCount: 24, TotalCount: 30, ScorePercent: 80},
		{Status: "completed", CorrectCount: 18, TotalCount: 30, ScorePercent: 60},
		{Status: "completed", CorrectCount: 12, TotalCount: 30, ScorePercent: 40},
		{Status: "in_progress", CorrectCount: 30, TotalCount: 30},
	}
	normalizePreExamScores(attempts)
	for i, want := range []float64{100, 75, 50, 0} {
		if math.Abs(attempts[i].ScorePercent-want) > 0.00001 {
			t.Fatalf("attempt %d: got %v, want %v", i, attempts[i].ScorePercent, want)
		}
	}
	if attempts[0].CorrectCount != 24 || attempts[0].TotalCount != 30 {
		t.Fatal("raw counts changed")
	}
	zero := []models.Attempt{{Status: "completed", TotalCount: 30}}
	normalizePreExamScores(zero)
	if zero[0].ScorePercent != 0 {
		t.Fatal("zero results must remain zero")
	}
}
