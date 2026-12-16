package storage

import (
	"errors"
	"testing"

	"dvgmu/test/internal/utils"
)

func TestValidateAutomaticSubmission(t *testing.T) {
	tests := []struct {
		name       string
		testType   string
		auto       bool
		screenshot bool
		deadline   bool
		want       error
	}{
		{"manual exam", "exam", false, false, false, nil},
		{"current leave", "current", true, false, false, nil},
		{"early exam without signal", "exam", true, false, false, utils.ErrAttemptTimeRemaining},
		{"exam screenshot signal", "exam", true, true, false, nil},
		{"deadline exam", "exam", true, false, true, nil},
		{"inconsistent signal", "exam", false, true, false, utils.ErrInvalidAnswer},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateAutomaticSubmission(tt.testType, tt.auto, tt.screenshot, tt.deadline)
			if !errors.Is(err, tt.want) {
				t.Fatalf("got %v, want %v", err, tt.want)
			}
		})
	}
}
