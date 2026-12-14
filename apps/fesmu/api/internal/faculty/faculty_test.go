package faculty

import "testing"

func TestCourse(t *testing.T) {
	for group, want := range map[string]int32{
		"10601": 6, " 20111 ": 1, "71101": 1, "10503": 5,
		"10001": 0, "10701": 0, "309": 3, "2А": 2, "": 0,
	} {
		if got := Course(group); got != want {
			t.Errorf("Course(%q) = %d, want %d", group, got, want)
		}
	}
}
