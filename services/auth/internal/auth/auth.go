package auth

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"dvgmu/auth/internal/utils"
	"fesmu/contract/auth/token"
	"golang.org/x/crypto/bcrypt"
)

type Config struct {
	Port         string
	JWTSecret    string
	JWTIssuer    string
	TokenTTL     time.Duration
	CookieSecure bool
	CookieDomain string
}

type ExternalIdentity struct {
	Issuer    string
	Subject   string
	MDMUserID int64
}

type IdentityMapper interface {
	ResolveUserID(context.Context, ExternalIdentity) (int64, error)
}

type CompleteLogin func(http.ResponseWriter, *http.Request, ExternalIdentity)

type IdentityProvider interface {
	RegisterRoutes(*http.ServeMux, CompleteLogin)
}

type Service struct {
	Port      string
	config    Config
	provider  IdentityProvider
	mapper    IdentityMapper
	users     UserClient
	passwords PasswordSetter
	log       *slog.Logger
}

type UserClient interface {
	MDMUserFetchByID(context.Context, int64) (*User, error)
}

type AccountTypeResolver interface {
	IsEmployee(context.Context, int64) (bool, error)
	IsStudent(context.Context, int64) (bool, error)
}

type PasswordSetter interface {
	SetPassword(context.Context, int64, string, string) error
}

type PasswordChanger interface {
	ChangePassword(context.Context, int64, string, string) error
}

type tokenResponse struct {
	UserID    string `json:"user_id"`
	ExpiresIn int64  `json:"expires_in"`
}

type User struct {
	ID          int64
	UUID        string
	Email       string
	Active      bool
	Roles       []string
	Permissions []string
}

func New(config Config, provider IdentityProvider, mapper IdentityMapper, users UserClient, passwords PasswordSetter, log *slog.Logger) (*Service, error) {
	if len(config.JWTSecret) < 32 {
		return nil, utils.ErrJWTSecretTooShort
	}
	if config.JWTIssuer == "" || config.TokenTTL <= 0 || provider == nil || mapper == nil || users == nil || passwords == nil {
		return nil, utils.ErrAuthDependenciesRequired
	}
	return &Service{Port: config.Port, config: config, provider: provider, mapper: mapper, users: users, passwords: passwords, log: log}, nil
}

func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	s.provider.RegisterRoutes(mux, s.completeLogin)
	mux.HandleFunc("GET /v1/auth/session", s.session)
	mux.HandleFunc("POST /v1/auth/logout", s.logout)
	mux.HandleFunc("PUT /v1/auth/password", s.changeOwnPassword)
	mux.HandleFunc("PUT /v1/admin/users/{id}/password", s.setUserPassword)
	return mux
}

func (s *Service) changeOwnPassword(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(token.AccessTokenCookieName)
	if err != nil {
		http.Error(w, "authentication required", http.StatusUnauthorized)
		return
	}
	claims, err := token.Verify(cookie.Value, []byte(s.config.JWTSecret), s.config.JWTIssuer, time.Now())
	if err != nil {
		http.Error(w, "authentication required", http.StatusUnauthorized)
		return
	}
	user, err := s.users.MDMUserFetchByID(r.Context(), claims.UserID)
	if err != nil || !user.Active || user.UUID != claims.Subject {
		http.Error(w, "authentication required", http.StatusUnauthorized)
		return
	}
	if isEmployeeOnly, err := s.employeeOnlyAccount(r.Context(), claims.UserID); err != nil {
		s.log.Error("could not resolve account type", slog.Int64("user_id", claims.UserID), slog.String("error", err.Error()))
		http.Error(w, "could not load user profile", http.StatusBadGateway)
		return
	} else if isEmployeeOnly {
		http.Error(w, "Пароль сотрудника меняется средствами Active Directory", http.StatusForbidden)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var input struct {
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
	}
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || input.CurrentPassword == "" || len([]rune(input.NewPassword)) < 8 {
		http.Error(w, "current password is required and new password must contain at least 8 characters", http.StatusBadRequest)
		return
	}
	changer, ok := s.passwords.(PasswordChanger)
	if !ok {
		http.Error(w, "password change is unavailable", http.StatusInternalServerError)
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		http.Error(w, "could not process password", http.StatusInternalServerError)
		return
	}
	if err := changer.ChangePassword(r.Context(), claims.UserID, input.CurrentPassword, string(hash)); err != nil {
		if errors.Is(err, utils.ErrInvalidCurrentPassword) {
			http.Error(w, "current password is incorrect", http.StatusUnauthorized)
			return
		}
		s.log.Error("could not change own password", slog.Int64("user_id", claims.UserID), slog.String("error", err.Error()))
		http.Error(w, "could not save password", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) setUserPassword(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(token.AccessTokenCookieName)
	if err != nil {
		http.Error(w, "authentication required", http.StatusUnauthorized)
		return
	}
	claims, err := token.Verify(cookie.Value, []byte(s.config.JWTSecret), s.config.JWTIssuer, time.Now())
	if err != nil {
		http.Error(w, "authentication required", http.StatusUnauthorized)
		return
	}
	actor, err := s.users.MDMUserFetchByID(r.Context(), claims.UserID)
	if err != nil || !actor.Active || actor.UUID != claims.Subject {
		http.Error(w, "authentication required", http.StatusUnauthorized)
		return
	}
	isAdmin := false
	for _, role := range actor.Roles {
		if role == "USER_ROLE_ADMIN" {
			isAdmin = true
			break
		}
	}
	if !isAdmin {
		http.Error(w, "administrator access required", http.StatusForbidden)
		return
	}
	targetID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || targetID <= 0 {
		http.Error(w, "invalid user id", http.StatusBadRequest)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var input struct {
		Password string `json:"password"`
	}
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || len([]rune(input.Password)) < 8 {
		http.Error(w, "password must contain at least 8 characters", http.StatusBadRequest)
		return
	}
	target, err := s.users.MDMUserFetchByID(r.Context(), targetID)
	if err != nil || !target.Active {
		http.Error(w, "active MDM user is required", http.StatusUnprocessableEntity)
		return
	}
	if isEmployeeOnly, err := s.employeeOnlyAccount(r.Context(), targetID); err != nil {
		s.log.Error("could not resolve target account type", slog.Int64("user_id", targetID), slog.String("error", err.Error()))
		http.Error(w, "could not load user profile", http.StatusBadGateway)
		return
	} else if isEmployeeOnly {
		http.Error(w, "Пароль сотрудника задаётся средствами Active Directory", http.StatusUnprocessableEntity)
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
	if err != nil {
		http.Error(w, "could not process password", http.StatusInternalServerError)
		return
	}
	if err := s.passwords.SetPassword(r.Context(), targetID, target.Email, string(hash)); err != nil {
		s.log.Error("could not set user password", slog.Int64("user_id", targetID), slog.String("error", err.Error()))
		http.Error(w, "could not save password", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) employeeOnlyAccount(ctx context.Context, userID int64) (bool, error) {
	resolver, ok := s.users.(AccountTypeResolver)
	if !ok {
		return false, nil
	}
	employee, err := resolver.IsEmployee(ctx, userID)
	if err != nil || !employee {
		return false, err
	}
	student, err := resolver.IsStudent(ctx, userID)
	return employee && !student, err
}

func (s *Service) completeLogin(w http.ResponseWriter, r *http.Request, external ExternalIdentity) {
	var userID int64
	var err error
	if external.Issuer == "adfs" {
		userID = external.MDMUserID
	} else {
		userID, err = s.mapper.ResolveUserID(r.Context(), external)
	}
	if err != nil || userID <= 0 {
		http.Error(w, "identity could not be linked to a local user", http.StatusUnauthorized)
		return
	}
	user, err := s.users.MDMUserFetchByID(r.Context(), userID)
	if err != nil {
		s.log.Error("could not fetch MDM user", slog.Int64("user_id", userID), slog.String("error", err.Error()))
		http.Error(w, "could not load user profile", http.StatusBadGateway)
		return
	}
	if external.Issuer == "adfs" && (external.Subject == "" || !strings.EqualFold(strings.TrimSpace(user.Email), external.Subject)) {
		http.Error(w, "invalid credentials", http.StatusUnauthorized)
		return
	}
	if !user.Active {
		http.Error(w, "user account is inactive", http.StatusForbidden)
		return
	}
	s.writeSession(w, user)
}

func (s *Service) session(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(token.AccessTokenCookieName)
	if err != nil {
		http.Error(w, "authentication required", http.StatusUnauthorized)
		return
	}
	claims, err := token.Verify(cookie.Value, []byte(s.config.JWTSecret), s.config.JWTIssuer, time.Now())
	if err != nil {
		s.clearSessionCookie(w)
		http.Error(w, "session expired", http.StatusUnauthorized)
		return
	}
	user, err := s.users.MDMUserFetchByID(r.Context(), claims.UserID)
	if err != nil {
		s.log.Error("could not refresh user session", slog.Int64("user_id", claims.UserID), slog.String("error", err.Error()))
		http.Error(w, "could not load user profile", http.StatusBadGateway)
		return
	}
	if !user.Active || user.UUID != claims.Subject {
		s.clearSessionCookie(w)
		http.Error(w, "user session is no longer valid", http.StatusUnauthorized)
		return
	}
	s.writeSession(w, user)
}

func (s *Service) logout(w http.ResponseWriter, _ *http.Request) {
	s.clearSessionCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) writeSession(w http.ResponseWriter, user *User) {
	now := time.Now()
	claims := token.Claims{
		Issuer:      s.config.JWTIssuer,
		Subject:     user.UUID,
		UserID:      user.ID,
		Roles:       user.Roles,
		Permissions: user.Permissions,
		IssuedAt:    now.Unix(),
		ExpiresAt:   now.Add(s.config.TokenTTL).Unix(),
	}
	accessToken, err := token.Sign(claims, []byte(s.config.JWTSecret))
	if err != nil {
		s.log.Error("could not issue access token", slog.String("error", err.Error()))
		http.Error(w, "could not issue access token", http.StatusInternalServerError)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     token.AccessTokenCookieName,
		Value:    accessToken,
		Path:     "/",
		Domain:   s.config.CookieDomain,
		Expires:  now.Add(s.config.TokenTTL),
		MaxAge:   int(s.config.TokenTTL.Seconds()),
		HttpOnly: true,
		Secure:   s.config.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(tokenResponse{UserID: strconv.FormatInt(user.ID, 10), ExpiresIn: int64(s.config.TokenTTL.Seconds())})
}

func (s *Service) clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     token.AccessTokenCookieName,
		Value:    "",
		Path:     "/",
		Domain:   s.config.CookieDomain,
		Expires:  time.Unix(1, 0),
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   s.config.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}
