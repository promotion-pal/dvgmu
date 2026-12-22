package grpc

import (
	"testing"

	"dvgmu/test/internal/domain/models"
)

func TestStudentResultVisibility(t *testing.T) {
	for _, kind := range []string{"current", "pre_exam", "exam", "gia"} {
		session := models.Session{Test: models.Test{Type: kind}, ShowResult: true, ResultsApproved: true}
		attempt := models.Attempt{ID: 1, Status: "completed", CorrectCount: 8, TotalCount: 10, ScorePercent: 80, Session: session}
		result := toProtoStudentAttemptResult(&attempt)
		listed := toProtoStudentSession(&models.StudentSession{Session: session, Attempt: &attempt})
		if kind == "current" {
			if result.CorrectCount != 8 || result.TotalCount != 10 || result.ScorePercent != 80 || listed.Result == nil || !listed.Session.ShowResult {
				t.Errorf("%s: current result was not published", kind)
			}
		} else if result.CorrectCount != 0 || result.TotalCount != 0 || result.ScorePercent != 0 || listed.Result != nil || listed.Session.ShowResult {
			t.Errorf("%s: student result was exposed", kind)
		}
	}
}
