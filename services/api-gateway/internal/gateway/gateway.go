package gateway

import (
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"dvgmu/api-gateway/internal/utils"
	"fesmu/contract/auth/token"
)

type Config struct {
	Port                    string
	AuthURL                 string
	MDMURL                  string
	TicketsURL              string
	TestURL                 string
	DormitoryURL            string
	FileURL                 string
	AnalyticsURL            string
	ControlURL              string
	PurchaseURL             string
	SchedulaURL             string
	SchedulaToken           string
	TasksURL                string
	SalariaURL              string
	NotificationURL         string
	InboxReaderToken        string
	FacilitiesURL           string
	FacilitiesReadToken     string
	FacilitiesInternalToken string
	JWTSecret               string
	JWTIssuer               string
	AllowedOrigins          []string
	SharedSecret            string
}

type Gateway struct {
	config  Config
	log     *slog.Logger
	Port    string
	proxies map[string]http.Handler
}

func New(config Config, log *slog.Logger) (*Gateway, error) {
	if len(config.JWTSecret) < 32 {
		return nil, utils.ErrJWTSecretTooShort
	}
	if len(config.SharedSecret) < 32 {
		return nil, utils.ErrGatewaySharedSecretTooShort
	}
	if config.JWTIssuer == "" {
		return nil, utils.ErrJWTIssuerRequired
	}
	if config.SchedulaURL != "" && len(config.SchedulaToken) < 32 {
		return nil, fmt.Errorf("schedula internal token must contain at least 32 characters")
	}
	if config.FacilitiesURL != "" && (len(config.FacilitiesReadToken) < 32 || len(config.FacilitiesInternalToken) < 32 || config.FacilitiesReadToken == config.FacilitiesInternalToken) {
		return nil, fmt.Errorf("facilities gateway tokens must be distinct and contain at least 32 characters")
	}
	if config.NotificationURL != "" && len(config.InboxReaderToken) < 32 {
		return nil, fmt.Errorf("inbox reader token must contain at least 32 characters")
	}
	proxies := map[string]http.Handler{}
	routes := map[string]string{
		"/api/auth/":       config.AuthURL,
		"/api/mdm/":        config.MDMURL,
		"/api/tickets/":    config.TicketsURL,
		"/api/test/":       config.TestURL,
		"/api/dormitory/":  config.DormitoryURL,
		"/api/file/":       config.FileURL,
		"/api/analytics/":  config.AnalyticsURL,
		"/api/control/":    config.ControlURL,
		"/api/purchase/":   config.PurchaseURL,
		"/api/schedula/":   config.SchedulaURL,
		"/api/tasks/":      config.TasksURL,
		"/api/facilities/": config.FacilitiesURL,
	}
	if config.SalariaURL != "" {
		routes["/api/salaria/"] = config.SalariaURL
	}
	if config.NotificationURL != "" {
		routes["/api/notifications/"] = config.NotificationURL
	}
	for prefix, target := range routes {
		proxy, err := newProxy(prefix, target)
		if err != nil {
			return nil, err
		}
		proxies[prefix] = proxy
	}
	return &Gateway{config: config, log: log, Port: config.Port, proxies: proxies}, nil
}

func (g *Gateway) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	for prefix, proxy := range g.proxies {
		mux.Handle(prefix, g.authenticate(prefix, proxy))
	}
	return g.cors(mux)
}

func (g *Gateway) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && !slices.Contains(g.config.AllowedOrigins, origin) {
			http.Error(w, "origin is not allowed", http.StatusForbidden)
			return
		}
		if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Connect-Protocol-Version, Connect-Timeout-Ms, Grpc-Timeout, X-Grpc-Web, X-User-Agent")
			w.Header().Set("Access-Control-Expose-Headers", "Grpc-Status, Grpc-Message, Grpc-Status-Details-Bin")
			w.Header().Set("Access-Control-Allow-Credentials", "true")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (g *Gateway) authenticate(prefix string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (prefix == "/api/auth/" && isPublicAuthRoute(r)) ||
			(prefix == "/api/schedula/" && isPublicSchedulaRoute(r)) ||
			(prefix == "/api/analytics/" && isPublicAnalyticsRoute(r)) ||
			(prefix == "/api/control/" && isPublicControlRoute(r)) ||
			(prefix == "/api/test/" && isPublicTestRoute(r)) {
			if prefix == "/api/schedula/" {
				r.Header.Del("Authorization")
				r.Header.Del("Cookie")
				r.Header.Set("Authorization", "Bearer "+g.config.SchedulaToken)
			}
			next.ServeHTTP(w, r)
			return
		}
		r.Header.Del("X-Internal-Service-Token")
		cookie, err := r.Cookie(token.AccessTokenCookieName)
		if err != nil {
			http.Error(w, "authentication cookie is required", http.StatusUnauthorized)
			return
		}
		claims, err := token.Verify(cookie.Value, []byte(g.config.JWTSecret), g.config.JWTIssuer, time.Now())
		if err != nil {
			http.Error(w, "invalid or expired authentication cookie", http.StatusUnauthorized)
			return
		}
		for _, key := range []string{"X-Authenticated-User-ID", "X-Authenticated-User-UUID", "X-Authenticated-Roles", "X-Authenticated-Permissions", "X-Gateway-Secret", "X-Schedula-User", "X-Inbox-User"} {
			r.Header.Del(key)
		}
		r.Header.Set("X-Authenticated-User-ID", strconv.FormatInt(claims.UserID, 10))
		r.Header.Set("X-Authenticated-User-UUID", claims.Subject)
		r.Header.Set("X-Authenticated-Roles", strings.Join(claims.Roles, ","))
		r.Header.Set("X-Authenticated-Permissions", strings.Join(claims.Permissions, ","))
		r.Header.Set("X-Gateway-Secret", g.config.SharedSecret)
		r.Header.Del("Authorization")
		if prefix == "/api/notifications/" {
			r.Header.Set("X-Inbox-User", claims.Subject)
			r.Header.Set("Authorization", "Bearer "+g.config.InboxReaderToken)
		}
		if prefix == "/api/schedula/" {
			r.Header.Set("Authorization", "Bearer "+g.config.SchedulaToken)
			r.Header.Set("X-Schedula-User", claims.Subject)
		}
		if prefix == "/api/facilities/" {
			permissions := strings.Split(r.Header.Get("X-Authenticated-Permissions"), ",")
			admin := slices.Contains(claims.Roles, "USER_ROLE_ADMIN") || slices.Contains(claims.Roles, "ADMIN")
			inventoryCall := strings.HasPrefix(r.URL.Path, "/api/facilities/contract.service.v1.InventoryService/")
			readPermission, managePermission := "USER_PERMISSION_FACILITIES_READ", "USER_PERMISSION_FACILITIES_MANAGE"
			if inventoryCall {
				readPermission, managePermission = "USER_PERMISSION_INVENTORY_READ", "USER_PERMISSION_INVENTORY_MANAGE"
			}
			manage := admin || slices.Contains(permissions, managePermission)
			read := manage || admin || slices.Contains(permissions, readPermission)
			if !read {
				http.Error(w, "нет доступа к инфраструктуре", http.StatusForbidden)
				return
			}
			token := g.config.FacilitiesReadToken
			if manage {
				token = g.config.FacilitiesInternalToken
			}
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if prefix != "/api/auth/" {
			r.Header.Del("Cookie")
		}
		next.ServeHTTP(w, r)
	})
}

func isPublicSchedulaRoute(r *http.Request) bool {
	if r.Method != http.MethodPost {
		return false
	}
	switch r.URL.Path {
	case "/api/schedula/contract.schedula.service.SchedulaService/PublicScheduleFetch",
		"/api/schedula/contract.schedula.service.SchedulaService/TermFetch",
		"/api/schedula/contract.schedula.service.SchedulaService/HolidayFetch":
		return true
	default:
		return false
	}
}

func isPublicControlRoute(r *http.Request) bool {
	if r.Method != http.MethodPost {
		return false
	}
	switch r.URL.Path {
	case "/api/control/contract.control.service.ContentService/PublicContentList",
		"/api/control/contract.control.service.ContentService/PublicContentFetchBySlug":
		return true
	default:
		return false
	}
}

func isPublicTestRoute(r *http.Request) bool {
	if r.Method != http.MethodPost {
		return false
	}
	switch r.URL.Path {
	case "/api/test/contract.test.service.TestService/PublicStudentSessionsList",
		"/api/test/contract.test.service.TestService/PublicAttemptStart",
		"/api/test/contract.test.service.TestService/PublicAttemptAnswerSave",
		"/api/test/contract.test.service.TestService/PublicAttemptSubmit":
		return true
	default:
		return false
	}
}

func isPublicAnalyticsRoute(r *http.Request) bool {
	if r.Method != http.MethodPost {
		return false
	}
	return strings.HasSuffix(r.URL.Path, "/AnalyticByID") || strings.HasSuffix(r.URL.Path, "/AnalyticRatingCreate")
}

func isPublicAuthRoute(r *http.Request) bool {
	switch {
	case r.Method == http.MethodPost && r.URL.Path == "/api/auth/v1/auth/token":
		return true
	case r.Method == http.MethodPost && (r.URL.Path == "/api/auth/v1/auth/student/activation" || r.URL.Path == "/api/auth/v1/auth/student/activation/complete"):
		return true
	case r.Method == http.MethodGet && r.URL.Path == "/api/auth/v1/auth/session":
		return true
	case r.Method == http.MethodPost && r.URL.Path == "/api/auth/v1/auth/logout":
		return true
	default:
		return false
	}
}

func newProxy(prefix, rawTarget string) (http.Handler, error) {
	target, err := url.Parse(rawTarget)
	if err != nil || target.Scheme == "" || target.Host == "" {
		return nil, fmt.Errorf("%w for %s", utils.ErrInvalidUpstreamURL, prefix)
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.ModifyResponse = func(response *http.Response) error {
		for _, header := range []string{
			"Access-Control-Allow-Origin",
			"Access-Control-Allow-Credentials",
			"Access-Control-Allow-Methods",
			"Access-Control-Allow-Headers",
			"Access-Control-Expose-Headers",
			"Access-Control-Max-Age",
		} {
			response.Header.Del(header)
		}
		return nil
	}
	originalDirector := proxy.Director
	proxy.Director = func(request *http.Request) {
		originalDirector(request)
		request.URL.Path = "/" + strings.TrimPrefix(strings.TrimPrefix(request.URL.Path, prefix), "/")
		request.URL.RawPath = ""
		request.Host = target.Host
	}
	return proxy, nil
}
