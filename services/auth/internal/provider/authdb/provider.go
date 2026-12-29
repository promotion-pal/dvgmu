package authdb

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/auth/internal/auth"
	"dvgmu/auth/internal/provider/adfs"
	"dvgmu/auth/internal/storage"
	"dvgmu/auth/internal/utils"
	"fesmu/contract/interservice"
	"fesmu/contract/notification/entity"
	"fesmu/contract/notification/enum"
	notificationpb "fesmu/contract/notification/service"
	"fesmu/contract/notification/service/serviceconnect"
	"golang.org/x/crypto/bcrypt"
)

type IdentityLookup interface {
	ByLogin(context.Context, string) (*storage.AuthIdentity, error)
	ByUserID(context.Context, int64) (*storage.AuthIdentity, error)
	AliasType(context.Context, int64, string) (string, error)
}

type Provider struct {
	identities IdentityLookup
	employees  EmployeeResolver
	adfs       adfs.Authenticator
	activation Activation
}

type Activation struct {
	Store     ActivationStore
	Mail      MailSender
	PortalURL string
}

type ActivationStore interface {
	CreateStudentActivation(context.Context, int64, string, string, time.Time) error
	StudentActivationUserID(context.Context, string) (int64, error)
	ActivateStudent(context.Context, string, string) (int64, error)
}

type MailSender interface {
	Send(context.Context, string, string, string) error
}

type notificationMail struct {
	client serviceconnect.NotificationServiceClient
	token  string
}

func (m notificationMail) Send(ctx context.Context, recipient, subject, body string) error {
	req := connect.NewRequest(&notificationpb.NotificationSendRequest{Message: &entity.NotificationMessage{
		Channel: enum.NotificationChannel_NOTIFICATION_CHANNEL_EMAIL, Recipient: recipient, Subject: subject, Body: body, IsHtml: true,
	}})
	interservice.SetInternalServiceToken(req.Header(), m.token)
	response, err := m.client.NotificationSend(ctx, req)
	if err != nil {
		return err
	}
	if !response.Msg.GetSuccess() {
		return errors.New("notification service rejected email")
	}
	return nil
}

func NewNotificationMail(baseURL, token string) MailSender {
	if strings.TrimSpace(baseURL) == "" {
		return nil
	}
	client := serviceconnect.NewNotificationServiceClient(interservice.NewHTTPClient(35*time.Second), strings.TrimRight(baseURL, "/"), interservice.GRPCOption())
	return notificationMail{client: client, token: token}
}

type EmployeeResolver interface {
	IsEmployee(context.Context, int64) (bool, error)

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

func (p *Provider) WithActivation(store ActivationStore, mail MailSender, portalURL string) *Provider {
	p.activation = Activation{Store: store, Mail: mail, PortalURL: strings.TrimSpace(portalURL)}
	return p
}

func (p *Provider) RegisterRoutes(mux *http.ServeMux, complete auth.CompleteLogin) {
	mux.HandleFunc("POST /v1/auth/student/activation", p.startStudentActivation)
	mux.HandleFunc("POST /v1/auth/student/activation/complete", func(w http.ResponseWriter, r *http.Request) { p.completeStudentActivation(w, r, complete) })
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
		login = strings.ToLower(strings.TrimSpace(login))
		if isCorporateEmail(login) {
			userID, found, err := p.employees.FindEmployeeByEmail(r.Context(), login)
			if err != nil {
				slog.Error("MDM employee email lookup failed", slog.String("error", err.Error()))
				http.Error(w, "identity provider unavailable", http.StatusServiceUnavailable)
				return
			}
			if found {
				slog.Info("MDM employee matched for AD FS login", slog.Int64("user_id", userID))
				if p.adfs == nil {
					http.Error(w, "employee authentication is unavailable", http.StatusServiceUnavailable)
					return
				}
				if err := p.adfs.Authenticate(r.Context(), login, input.Password); err != nil {
					if errors.Is(err, adfs.ErrInvalidCredentials) {
						slog.Warn("AD FS rejected employee credentials", slog.Int64("user_id", userID), slog.String("error", err.Error()))
						http.Error(w, "invalid credentials", http.StatusUnauthorized)
					} else {
						slog.Error("AD FS authentication failed", slog.String("error", err.Error()))
						http.Error(w, "identity provider unavailable", http.StatusBadGateway)
					}
					return
				}
				slog.Info("AD FS employee credentials accepted", slog.Int64("user_id", userID))
				complete(w, r, auth.ExternalIdentity{Issuer: "adfs", Subject: login, MDMUserID: userID})
				return
			}
			slog.Info("No active MDM employee matches corporate email")
		}
		identity, err := p.identities.ByLogin(r.Context(), login)
		if errors.Is(err, utils.ErrIdentityNotFound) {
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
				// A stale local identity must never authenticate an employee.
				http.Error(w, "invalid credentials", http.StatusUnauthorized)
				return
			}
		}
		if studentResolver, ok := p.employees.(interface {
			IsStudent(context.Context, int64) (bool, error)
		}); ok {
			isStudent, err := studentResolver.IsStudent(r.Context(), identity.MDMUserID)
			if err != nil {
				slog.Error("MDM student lookup failed", slog.String("error", err.Error()))
				http.Error(w, "identity provider unavailable", http.StatusServiceUnavailable)
				return
			}
			if isStudent && !identity.StudentPasswordSet {
				http.Error(w, "Сначала активируйте студенческую учётную запись по ссылке из письма", http.StatusForbidden)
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

func (p *Provider) startStudentActivation(w http.ResponseWriter, r *http.Request) {
	if p.activation.Store == nil || p.activation.Mail == nil || p.activation.PortalURL == "" {
		http.Error(w, "student activation is unavailable", http.StatusServiceUnavailable)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var input struct {
		Login string `json:"login"`
		Email string `json:"email"`
	}
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || strings.TrimSpace(input.Login) == "" || !validEmail(input.Email) {
		http.Error(w, "login and valid email are required", http.StatusBadRequest)
		return
	}
	login := strings.ToLower(strings.TrimSpace(input.Login))
	identity, err := p.identities.ByLogin(r.Context(), login)
	if err != nil {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	aliasType, err := p.identities.AliasType(r.Context(), identity.MDMUserID, login)
	if err != nil || aliasType != "record_book" || identity.StudentPasswordSet {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	students, ok := p.employees.(interface {
		IsEligibleStudent(context.Context, int64) (bool, error)
	})
	if !ok {
		http.Error(w, "student verification is unavailable", http.StatusServiceUnavailable)
		return
	}
	isStudent, err := students.IsEligibleStudent(r.Context(), identity.MDMUserID)
	if err != nil {
		http.Error(w, "student verification is unavailable", http.StatusServiceUnavailable)
		return
	}
	if !isStudent {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	if users, ok := p.employees.(interface {
		MDMUserFetchByID(context.Context, int64) (*auth.User, error)
	}); ok {
		user, err := users.MDMUserFetchByID(r.Context(), identity.MDMUserID)
		if err != nil || user == nil || !user.Active {
			w.WriteHeader(http.StatusAccepted)
			return
		}
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		http.Error(w, "could not create activation link", http.StatusInternalServerError)
		return
	}
	token := hex.EncodeToString(secret)
	digest := sha256.Sum256([]byte(token))
	if err := p.activation.Store.CreateStudentActivation(r.Context(), identity.MDMUserID, input.Email, hex.EncodeToString(digest[:]), time.Now().Add(30*time.Minute)); err != nil {
		if errors.Is(err, utils.ErrActivationRateLimited) {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		slog.Error("could not create student activation", slog.String("error", err.Error()))
		http.Error(w, "could not start activation", http.StatusInternalServerError)
		return
	}
	link := strings.TrimRight(p.activation.PortalURL, "/") + "/auth?activation=" + url.QueryEscape(token)
	body := fmt.Sprintf("<p>Для активации личного кабинета установите пароль.</p><p><a href=\"%s\">Активировать учётную запись</a></p><p>Ссылка действует 30 минут и используется один раз.</p><p>Если вы не запрашивали активацию, проигнорируйте письмо.</p>", html.EscapeString(link))
	if err := p.activation.Mail.Send(r.Context(), input.Email, "Активация личного кабинета студента", body); err != nil {
		slog.Error("could not send student activation email", slog.String("error", err.Error()))
		w.WriteHeader(http.StatusAccepted)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func (p *Provider) completeStudentActivation(w http.ResponseWriter, r *http.Request, complete auth.CompleteLogin) {
	if p.activation.Store == nil {
		http.Error(w, "student activation is unavailable", http.StatusServiceUnavailable)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var input struct {
		Token    string `json:"token"`
		Password string `json:"password"`
		Confirm  string `json:"password_confirmation"`
	}
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || len(input.Token) != 64 {
		http.Error(w, "Ссылка активации повреждена. Запросите новую.", http.StatusBadRequest)
		return
	}
	if input.Password != input.Confirm {
		http.Error(w, "Пароли не совпадают.", http.StatusBadRequest)
		return
	}
	if len([]rune(input.Password)) < 8 {
		http.Error(w, "Пароль должен содержать не менее 8 символов.", http.StatusBadRequest)
		return
	}
	if len([]byte(input.Password)) > 72 {
		http.Error(w, "Пароль слишком длинный. Сократите его и попробуйте снова.", http.StatusBadRequest)
		return
	}
	digest := sha256.Sum256([]byte(input.Token))
	tokenHash := hex.EncodeToString(digest[:])
	userID, err := p.activation.Store.StudentActivationUserID(r.Context(), tokenHash)
	if err != nil {
		http.Error(w, "ссылка активации недействительна или уже использована", http.StatusUnauthorized)
		return
	}
	if students, ok := p.employees.(interface {
		IsEligibleStudent(context.Context, int64) (bool, error)
	}); !ok {
		http.Error(w, "student verification is unavailable", http.StatusServiceUnavailable)
		return
	} else if eligible, err := students.IsEligibleStudent(r.Context(), userID); err != nil || !eligible {
		http.Error(w, "ссылка активации недействительна или уже использована", http.StatusUnauthorized)
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
	if err != nil {
		http.Error(w, "could not process password", http.StatusInternalServerError)
		return
	}
	userID, err = p.activation.Store.ActivateStudent(r.Context(), tokenHash, string(hash))
	if err != nil {
		http.Error(w, "ссылка активации недействительна или уже использована", http.StatusUnauthorized)
		return
	}
	identity, err := p.identities.ByUserID(r.Context(), userID)
	if err != nil {
		http.Error(w, "could not load activated account", http.StatusInternalServerError)
		return
	}
	complete(w, r, auth.ExternalIdentity{Issuer: "auth-test-db", Subject: identity.Subject})
}

func validEmail(value string) bool {
	value = strings.TrimSpace(value)
	address, err := mail.ParseAddress(value)
	return err == nil && address.Address == value && len(value) <= 320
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
	if identity.Issuer != "auth-test-db" {
		return 0, utils.ErrUnsupportedIdentityIssuer
	}
	linked, err := m.identities.BySubject(ctx, identity.Subject)
	if err != nil {
		return 0, err
	}
	return linked.MDMUserID, nil
}
