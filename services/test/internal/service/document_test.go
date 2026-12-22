package service

import (
	"testing"
	"time"

	"dvgmu/test/internal/domain/models"
)

func TestPreExamStatementHeading(t *testing.T) {
	open := time.Date(2026, time.December, 15, 9, 0, 0, 0, time.UTC)
	session := models.Session{OpensAt: &open, Test: models.Test{FacultyCode: 11, Course: 2, Title: "Информатика 01"}}
	if got, want := preExamStatementHeading(session), "Ведомость тестирования за 3 семестр по специальности (11) Медицинская биохимия (очная форма обучения) - высшее образование"; got != want {
		t.Errorf("heading = %q, want %q", got, want)
	}
	if got, want := preExamVariantTitle(session), "26/27 Информатика 01"; got != want {
		t.Errorf("variant = %q, want %q", got, want)
	}
	session.Targets = []models.SessionGroup{{Semester: "4 семестр"}}
	if got, want := preExamStatementHeading(session), "Ведомость тестирования за 4 семестр по специальности (11) Медицинская биохимия (очная форма обучения) - высшее образование"; got != want {
		t.Errorf("explicit semester heading = %q, want %q", got, want)
	}
	session.Test.Title = "25/26 Информатика 01"
	if got := preExamVariantTitle(session); got != session.Test.Title {
		t.Errorf("existing academic year duplicated: %q", got)
	}
}

func TestStatementSummaryDecimals(t *testing.T) {
	row := statementSummaryRow(&statementGroupStats{code: "11200", correct: 2, total: 3, completed: 3, gradePoints: 7, grades: [4]int{0, 0, 1, 2}}, true)
	want := []string{"11200", "66,67%", "2,33", "0(0%)", "0(0%)", "1(33,33%)", "2(66,67%)"}
	for i := range want {
		if row[i] != want[i] {
			t.Errorf("column %d = %q, want %q", i, row[i], want[i])
		}
	}
}
