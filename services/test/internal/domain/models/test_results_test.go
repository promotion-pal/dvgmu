package models

import "testing"

func TestStudentResultsPublished(t *testing.T) {
	for _, kind := range []string{"current", "pre_exam", "exam", "gia", ""} {
		for _, show := range []bool{false, true} {
			for _, approved := range []bool{false, true} {
				session := Session{Test: Test{Type: kind}, ShowResult: show, ResultsApproved: approved}
				if got, want := session.StudentResultsPublished(), kind == "current"; got != want {
					t.Errorf("%s show=%v approved=%v: got %v, want %v", kind, show, approved, got, want)
				}
			}
		}
	}
}
