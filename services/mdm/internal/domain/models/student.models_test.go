package models

import "testing"

func TestCanonicalGroupCode(t *testing.T) {
	tests := []struct {
		name       string
		group      string
		recordBook string
		want       string
	}{
		{name: "short group gets faculty prefix", group: "309", recordBook: "2023100", want: "20309"},
		{name: "full group is unchanged", group: "20309", recordBook: "2023100", want: "20309"},
		{name: "unknown faculty stays unchanged", group: "309", recordBook: "0023009", want: "309"},
		{name: "nonnumeric group stays unchanged", group: "3A9", recordBook: "2023100", want: "3A9"},
		{name: "whitespace is trimmed", group: " 309 ", recordBook: "2023100", want: "20309"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			student := &Student{Group: test.group, RecordBook: test.recordBook}
			if got := student.CanonicalGroupCode(); got != test.want {
				t.Fatalf("CanonicalGroupCode() = %q, want %q", got, test.want)
			}
		})
	}
}
