package authdb

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"dvgmu/auth/internal/auth"
	"dvgmu/auth/internal/storage"
	"dvgmu/auth/internal/utils"
	"golang.org/x/crypto/bcrypt"
)

type Provider struct {
	identities *storage.IdentityStore
}

type loginRequest struct {
	Login    string `json:"login"`
	Email    string `json:"email"` // legacy client compatibility
	Password string `json:"password"`
}

func New(identities *storage.IdentityStore) *Provider {
	return &Provider{identities: identities}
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
		if errors.Is(err, utils.ErrIdentityNotFound) || err == nil && bcrypt.CompareHashAndPassword([]byte(identity.PasswordHash), []byte(input.Password)) != nil {
			http.Error(w, "invalid credentials", http.StatusUnauthorized)
			return
		}
		if err != nil {
			slog.Error("Auth identity lookup failed", slog.String("error", err.Error()))
			http.Error(w, "identity provider unavailable", http.StatusServiceUnavailable)
			return
		}
		complete(w, r, auth.ExternalIdentity{Issuer: "auth-test-db", Subject: identity.Subject})
	})
}

type Mapper struct {
	identities *storage.IdentityStore
}

func NewMapper(identities *storage.IdentityStore) *Mapper {
	return &Mapper{identities: identities}
}

func (m *Mapper) ResolveUserID(ctx context.Context, identity auth.ExternalIdentity) (int64, error) {
	if identity.Issuer != "auth-test-db" {
		return 0, utils.ErrUnsupportedIdentityIssuer
	}
	linked, err := m.identities.BySubject(ctx, identity.Subject)
	if err != nil {
		return 0, err
	}
	return linked.MDMUserID, nil
}
