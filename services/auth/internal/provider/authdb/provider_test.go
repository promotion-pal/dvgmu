package authdb

import "testing"

func TestIsLocalStudentLogin(t *testing.T) {
	tests := []struct {
		name      string
		aliasType string
		login     string
		want      bool
	}{
		{name: "record book", aliasType: "record_book", login: "5522026", want: true},
		{name: "student email alias", aliasType: "email", login: "student@example.org", want: true},
		{name: "staff email alias", aliasType: "email", login: "employee@fesmu.ru", want: false},
		{name: "non-aliased login", login: "student@example.org", want: false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := isLocalStudentLogin(test.aliasType, test.login); got != test.want {
				t.Fatalf("isLocalStudentLogin(%q, %q) = %t, want %t", test.aliasType, test.login, got, test.want)
			}
		})
	}
}
