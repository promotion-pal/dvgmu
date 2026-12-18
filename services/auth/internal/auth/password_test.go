package auth

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"dvgmu/auth/internal/utils"
	"fesmu/contract/auth/token"
	"golang.org/x/crypto/bcrypt"
)

const passwordTestSecret = "test-password-secret-with-at-least-32-bytes"

type passwordTestUsers struct {
	users     map[int64]*User
	employees map[int64]bool
	students  map[int64]bool
}

func (u *passwordTestUsers) MDMUserFetchByID(_ context.Context, id int64) (*User, error) {
	user, ok := u.users[id]
	if !ok {
		return nil, errors.New("user not found")
	}
	return user, nil
}

func (u *passwordTestUsers) IsEmployee(_ context.Context, id int64) (bool, error) {
	return u.employees[id], nil
}

func (u *passwordTestUsers) IsStudent(_ context.Context, id int64) (bool, error) {
	return u.students[id], nil
}

type passwordTestStore struct {
	setUserID    int64
	setEmail     string
	setHash      string
	changeUserID int64
	changeHash   string
	current      string
}

func (s *passwordTestStore) SetPassword(_ context.Context, id int64, email, hash string) error {
	s.setUserID, s.setEmail, s.setHash = id, email, hash
	return nil
}

func (s *passwordTestStore) ChangePassword(_ context.Context, id int64, currentPassword, hash string) error {
	if currentPassword != s.current {
		return utils.ErrInvalidCurrentPassword
	}
	s.changeUserID, s.changeHash = id, hash
	return nil
}

func TestChangeOwnPasswordUpdatesStudentAuthPassword(t *testing.T) {
	users := &passwordTestUsers{
		users:     map[int64]*User{42: {ID: 42, UUID: "student-uuid", Active: true}},
		employees: map[int64]bool{42: true},
		students:  map[int64]bool{42: true},
	}
	store := &passwordTestStore{current: "current-pass"}
	service := passwordTestService(users, store)
	request := passwordTestRequest(t, http.MethodPut, "/v1/auth/password", 42, "student-uuid", `{"current_password":"current-pass","new_password":"new-pass-123"}`)
	recorder := httptest.NewRecorder()

	service.changeOwnPassword(recorder, request)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("status = %d, body = %q", recorder.Code, recorder.Body.String())
	}
	if store.changeUserID != 42 || bcrypt.CompareHashAndPassword([]byte(store.changeHash), []byte("new-pass-123")) != nil {
		t.Fatal("student password hash was not updated")
	}
}

func TestAdminCanSetPasswordForStudent(t *testing.T) {
	users := &passwordTestUsers{
		users: map[int64]*User{
			7:  {ID: 7, UUID: "admin-uuid", Active: true, Roles: []string{"USER_ROLE_ADMIN"}},
			42: {ID: 42, UUID: "student-uuid", Active: true, Email: "student@example.org"},
		},
		employees: map[int64]bool{42: true},
		students:  map[int64]bool{42: true},
	}
	store := &passwordTestStore{}
	service := passwordTestService(users, store)
	request := passwordTestRequest(t, http.MethodPut, "/v1/admin/users/42/password", 7, "admin-uuid", `{"password":"new-pass-123"}`)
	request.SetPathValue("id", strconv.FormatInt(42, 10))
	recorder := httptest.NewRecorder()

	service.setUserPassword(recorder, request)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("status = %d, body = %q", recorder.Code, recorder.Body.String())
	}
	if store.setUserID != 42 || store.setEmail != "student@example.org" || bcrypt.CompareHashAndPassword([]byte(store.setHash), []byte("new-pass-123")) != nil {
		t.Fatal("student password was not saved to Auth")
	}
}

func TestAdminCannotSetLocalPasswordForEmployeeOnly(t *testing.T) {
	users := &passwordTestUsers{
		users: map[int64]*User{
			7:  {ID: 7, UUID: "admin-uuid", Active: true, Roles: []string{"USER_ROLE_ADMIN"}},
			84: {ID: 84, UUID: "employee-uuid", Active: true},
		},
		employees: map[int64]bool{84: true},
		students:  map[int64]bool{},
	}
	store := &passwordTestStore{}
	service := passwordTestService(users, store)
	request := passwordTestRequest(t, http.MethodPut, "/v1/admin/users/84/password", 7, "admin-uuid", `{"password":"new-pass-123"}`)
	request.SetPathValue("id", "84")
	recorder := httptest.NewRecorder()

	service.setUserPassword(recorder, request)

	if recorder.Code != http.StatusUnprocessableEntity || !strings.Contains(recorder.Body.String(), "средствами Active Directory") {
		t.Fatalf("status = %d, body = %q", recorder.Code, recorder.Body.String())
	}
	if store.setUserID != 0 {
		t.Fatal("Auth password store should not be called for employee-only account")
	}
}

func passwordTestService(users UserClient, passwords PasswordSetter) *Service {
	return &Service{
		config:    Config{JWTSecret: passwordTestSecret, JWTIssuer: "auth-test"},
		users:     users,
		passwords: passwords,
		log:       slog.Default(),
	}
}

func passwordTestRequest(t *testing.T, method, path string, actorID int64, subject, body string) *http.Request {
	t.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	now := time.Now()
	value, err := token.Sign(token.Claims{
		Issuer:    "auth-test",
		Subject:   subject,
		UserID:    actorID,
		IssuedAt:  now.Add(-time.Minute).Unix(),
		ExpiresAt: now.Add(time.Hour).Unix(),
	}, []byte(passwordTestSecret))
	if err != nil {
		t.Fatal(err)
	}
	request.AddCookie(&http.Cookie{Name: token.AccessTokenCookieName, Value: value})
	return request
}
