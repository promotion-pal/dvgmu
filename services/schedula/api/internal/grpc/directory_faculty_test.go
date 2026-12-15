package grpc

import "testing"

func TestReviewFaculty(t *testing.T) {
	for program, want := range map[int32]int32{
		10: 10, 11: 40, 20: 20, 30: 30, 40: 40, 55: 71, 56: 71, 57: 71, 71: 71,
		60: 0, 62: 0, 64: 0, 99: 0,
	} {
		if got := reviewFaculty(program); got != want {
			t.Errorf("program %d: review faculty %d, want %d", program, got, want)
		}
	}
}
