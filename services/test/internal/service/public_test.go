package service

import "testing"

func TestPublicTestType(t *testing.T) {
	for _, tc := range []struct {
		kind string
		want bool
	}{
		{"exam", true},
		{"pre_exam", true},
		{"gia", true},
		{"current", false},
		{"", false},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			if got := publicTestType(tc.kind); got != tc.want {
				t.Fatalf("publicTestType(%q) = %v, want %v", tc.kind, got, tc.want)
			}
		})
	}
}
