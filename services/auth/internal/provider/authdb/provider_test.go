package authdb

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"dvgmu/auth/internal/auth"
	"dvgmu/auth/internal/storage"
	"dvgmu/auth/internal/utils"
)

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

func TestEmployeeCanLoginByMDMEmailWithoutAuthIdentity(t *testing.T) {
	provider := New(
		missingIdentityLookup{},
		employeeEmailLookup{userID: 42},
		acceptingADFS{},
	)
	var got auth.ExternalIdentity
	mux := http.NewServeMux()
	provider.RegisterRoutes(mux, func(w http.ResponseWriter, _ *http.Request, identity auth.ExternalIdentity) {
		got = identity
		w.WriteHeader(http.StatusNoContent)
	})

	request := httptest.NewRequest(http.MethodPost, "/v1/auth/token", strings.NewReader(`{"login":"new.employee@fesmu.ru","password":"domain-password"}`))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)

	if response.Code != http.StatusNoContent {
		t.Fatalf("status = %d, body = %q", response.Code, response.Body.String())
	}
	if got.Issuer != "adfs" || got.MDMUserID != 42 {
		t.Fatalf("identity = %+v, want AD FS identity linked to MDM user 42", got)
	}
}

type missingIdentityLookup struct{}

func (missingIdentityLookup) ByLogin(context.Context, string) (*storage.AuthIdentity, error) {
	return nil, utils.ErrIdentityNotFound
}

func (missingIdentityLookup) ByUserID(context.Context, int64) (*storage.AuthIdentity, error) {
	return nil, utils.ErrIdentityNotFound
}

func (missingIdentityLookup) AliasType(context.Context, int64, string) (string, error) {
	return "", utils.ErrIdentityNotFound
}

type employeeEmailLookup struct{ userID int64 }

func (employeeEmailLookup) IsEmployee(context.Context, int64) (bool, error) { return false, nil }
func (lookup employeeEmailLookup) FindEmployeeByEmail(context.Context, string) (int64, bool, error) {
	return lookup.userID, true, nil
}

type acceptingADFS struct{}

func (acceptingADFS) Authenticate(_ context.Context, login, password string) error {
	if login != "new.employee@fesmu.ru" || password != "domain-password" {
		return errors.New("unexpected AD FS credentials")
	}
	return nil
}
