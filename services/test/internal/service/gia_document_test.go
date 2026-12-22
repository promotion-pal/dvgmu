package service

import (
	"testing"
	"time"

	"dvgmu/test/internal/domain/models"
)

func TestGiaHistoryText(t *testing.T) {
	earlier := time.Date(2026, 12, 14, 3, 0, 0, 0, time.UTC)
	current := time.Date(2026, 12, 28, 3, 0, 0, 0, time.UTC)
	later := current.Add(time.Hour)
	attempt := models.Attempt{CompletedAt: &current, CorrectCount: 94, TotalCount: 100}
	history := []models.GiaResultHistory{
		{ResultAt: earlier, CorrectCount: 86, TotalCount: 100},
		{ResultAt: later, ScorePercent: 99},
	}
	if got, want := giaHistoryText(history, attempt), "14.12.2026 — 86\n28.12.2026 — 94"; got != want {
		t.Fatalf("history = %q, want %q", got, want)
	}
	if got := giaHistoryText(history[1:], attempt); got != "" {
		t.Fatalf("future result included: %q", got)
	}
}

func TestGiaStatementSpecialty(t *testing.T) {
	session := models.Session{Test: models.Test{FacultyCode: 40}}
	if got := giaStatementSpecialty(session); got != "Фармация" {
		t.Fatalf("specialty = %q", got)
	}
	session.Targets = []models.SessionGroup{{Specialty: "40.05.01 Фармация"}}
	if got := giaStatementSpecialty(session); got != "Фармация" {
		t.Fatalf("target specialty = %q", got)
	}
}
