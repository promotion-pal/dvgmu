package models

import "testing"

func TestStudentResultsPublished(t *testing.T) {
	for _, tc := range []struct {
		kind                 string
		show, approved, want bool
	}{
		{"pre_exam", true, false, true},
		{"pre_exam", false, false, false},
		{"exam", true, false, false},
		{"exam", true, true, true},
		{"gia", true, false, false},
		{"gia", true, true, true},
		{"current", true, true, false},
	} {
		session := Session{Test: Test{Type: tc.kind}, ShowResult: tc.show, ResultsApproved: tc.approved}
		if got := session.StudentResultsPublished(); got != tc.want {
			t.Errorf("%s show=%v approved=%v: got %v, want %v", tc.kind, tc.show, tc.approved, got, tc.want)
		}
	}
}
