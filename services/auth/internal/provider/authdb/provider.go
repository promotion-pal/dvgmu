package authdb

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"dvgmu/auth/internal/auth"
	"dvgmu/auth/internal/provider/adfs"
	"dvgmu/auth/internal/storage"
	"dvgmu/auth/internal/utils"
	"golang.org/x/crypto/bcrypt"
)

type IdentityLookup interface {
	ByLogin(context.Context, string) (*storage.AuthIdentity, error)
	AliasType(context.Context, int64, string) (string, error)
}

type Provider struct {
	identities IdentityLookup
	employees  EmployeeResolver
	adfs       adfs.Authenticator
}

type EmployeeResolver interface {
	IsEmployee(context.Context, int64) (bool, error)
}

type EmployeeEmailResolver interface {
	FindEmployeeByEmail(context.Context, string) (int64, bool, error)
}

type loginRequest struct {
	Login    string `json:"login"`
	Email    string `json:"email"` // legacy client compatibility
	Password string `json:"password"`
}

func New(identities IdentityLookup, employees EmployeeResolver, authenticator adfs.Authenticator) *Provider {
	return &Provider{identities: identities, employees: employees, adfs: authenticator}
}

func (p *Provider) RegisterRoutes(mux *http.ServeMux, complete auth.CompleteLogin) {
	mux.HandleFunc("POST /v1/auth/token", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
		var input loginRequest
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&input); err != nil {
			http.Error(w, "invalid login request", http.StatusBadRequest)
			return
		}
		login := input.Login
		if strings.TrimSpace(login) == "" {
			login = input.Email
		}
		if strings.TrimSpace(login) == "" || input.Password == "" {
			http.Error(w, "login and password are required", http.StatusBadRequest)
			return
		}
		identity, err := p.identities.ByLogin(r.Context(), login)
		if errors.Is(err, utils.ErrIdentityNotFound) {
			if isCorporateEmail(login) {
				if resolver, ok := p.employees.(EmployeeEmailResolver); ok {
					userID, found, lookupErr := resolver.FindEmployeeByEmail(r.Context(), login)
					if lookupErr != nil {
						slog.Error("MDM employee email lookup failed", slog.String("error", lookupErr.Error()))
						http.Error(w, "identity provider unavailable", http.StatusServiceUnavailable)
						return
					}
					if found {
						if p.adfs == nil {
							http.Error(w, "employee authentication is unavailable", http.StatusServiceUnavailable)
							return
						}
						if authErr := p.adfs.Authenticate(r.Context(), login, input.Password); authErr != nil {
							if !errors.Is(authErr, adfs.ErrInvalidCredentials) {
								slog.Error("AD FS authentication failed", slog.String("error", authErr.Error()))
								http.Error(w, "identity provider unavailable", http.StatusBadGateway)
								return
							}
							http.Error(w, "invalid credentials", http.StatusUnauthorized)
							return
						}
						complete(w, r, auth.ExternalIdentity{Issuer: "adfs", MDMUserID: userID})
						return
					}
				}
			}
			http.Error(w, "invalid credentials", http.StatusUnauthorized)
			return
		}
		if err != nil {
			slog.Error("Auth identity lookup failed", slog.String("error", err.Error()))
			http.Error(w, "identity provider unavailable", http.StatusServiceUnavailable)
			return
		}
		aliasType, err := p.identities.AliasType(r.Context(), identity.MDMUserID, login)
		if err != nil {
			slog.Error("Auth alias lookup failed", slog.String("error", err.Error()))
			http.Error(w, "identity provider unavailable", http.StatusServiceUnavailable)
			return
		}
		isStudentLogin := isLocalStudentLogin(aliasType, login)
		if !isStudentLogin && p.employees != nil {
			isEmployee, err := p.employees.IsEmployee(r.Context(), identity.MDMUserID)
			if err != nil {
				slog.Error("MDM employee lookup failed", slog.String("error", err.Error()))
				http.Error(w, "identity provider unavailable", http.StatusServiceUnavailable)
				return
			}
			if isEmployee {
				if p.adfs == nil {
					http.Error(w, "employee authentication is unavailable", http.StatusServiceUnavailable)
					return
				}
				if err := p.adfs.Authenticate(r.Context(), login, input.Password); err != nil {
					if !errors.Is(err, adfs.ErrInvalidCredentials) {
						slog.Error("AD FS authentication failed", slog.String("error", err.Error()))
						http.Error(w, "identity provider unavailable", http.StatusBadGateway)
						return
					}
					http.Error(w, "invalid credentials", http.StatusUnauthorized)
					return
				}
				complete(w, r, auth.ExternalIdentity{Issuer: "adfs", Subject: identity.Subject})
				return
			}
		}
		if bcrypt.CompareHashAndPassword([]byte(identity.PasswordHash), []byte(input.Password)) != nil {
			http.Error(w, "invalid credentials", http.StatusUnauthorized)
			return
		}
		complete(w, r, auth.ExternalIdentity{Issuer: "auth-test-db", Subject: identity.Subject})
	})
}

func isCorporateEmail(login string) bool {
	return strings.HasSuffix(strings.ToLower(strings.TrimSpace(login)), "@fesmu.ru")
}

func isLocalStudentLogin(aliasType, login string) bool {
	if aliasType == "record_book" {
		return true
	}
	return aliasType == "email" && !strings.HasSuffix(strings.ToLower(strings.TrimSpace(login)), "@fesmu.ru")
}

type Mapper struct {
	identities *storage.IdentityStore
}

func NewMapper(identities *storage.IdentityStore) *Mapper {
	return &Mapper{identities: identities}
}

func (m *Mapper) ResolveUserID(ctx context.Context, identity auth.ExternalIdentity) (int64, error) {
	if identity.Issuer != "auth-test-db" && identity.Issuer != "adfs" {
		return 0, utils.ErrUnsupportedIdentityIssuer
	}
	linked, err := m.identities.BySubject(ctx, identity.Subject)
	if err != nil {
		return 0, err
	}
	return linked.MDMUserID, nil
}
