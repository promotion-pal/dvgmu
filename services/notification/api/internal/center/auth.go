package center

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"regexp"
	"slices"
	"strings"

	"connectrpc.com/connect"
)

type Source struct {
	Name       string   `json:"name"`
	Token      string   `json:"token"`
	Operations []string `json:"operations"`
	Categories []string `json:"categories"`
}

func (s Source) Allows(category string) bool { return slices.Contains(s.Categories, category) }

type userKey struct{}
type sourceKey struct{}

func withUser(ctx context.Context, uuid string) context.Context {
	return context.WithValue(ctx, userKey{}, uuid)
}
func userID(ctx context.Context) string { id, _ := ctx.Value(userKey{}).(string); return id }
func withSource(ctx context.Context, s Source) context.Context {
	return context.WithValue(ctx, sourceKey{}, s)
}
func sourceFrom(ctx context.Context) Source { s, _ := ctx.Value(sourceKey{}).(Source); return s }

type Credentials struct {
	portal  string
	legacy  string
	sources []Source
	log     *slog.Logger
}

func NewCredentials(log *slog.Logger, portal, legacy, raw string) (*Credentials, error) {
	credentials := &Credentials{portal: portal, legacy: legacy, log: log}
	if raw != "" && json.Unmarshal([]byte(raw), &credentials.sources) != nil {
		return nil, errors.New("invalid NOTIFICATION_SOURCES JSON")
	}
	validName := regexp.MustCompile("^[a-z][a-z0-9._-]{0,63}$")
	validToken := func(t string) bool { return len(t) >= 16 && !strings.ContainsAny(t, " \t\r\n") }
	if !validToken(portal) || (legacy != "" && (!validToken(legacy) || legacy == portal)) {
		return nil, errors.New("configure distinct notification tokens of at least 16 characters")
	}
	seen := map[string]bool{portal: true, legacy: true}
	names := map[string]bool{"portal": true}
	for _, s := range credentials.sources {
		if !validName.MatchString(s.Name) || names[s.Name] || !validToken(s.Token) || seen[s.Token] || len(s.Operations) == 0 || len(s.Categories) == 0 {
			return nil, errors.New("invalid or duplicate notification source")
		}
		for _, op := range s.Operations {
			switch op {
			case "Publish", "PublishBatch", "Resolve", "GetDeliveryStatus":
			default:
				return nil, errors.New("invalid notification operation")
			}
		}
		for _, category := range s.Categories {
			if !validName.MatchString(category) || category == "announcements" {
				return nil, errors.New("invalid or reserved notification category")
			}
		}
		seen[s.Token] = true
		names[s.Name] = true
	}
	return credentials, nil
}

func matches(token, header string) bool {
	return token != "" && subtle.ConstantTimeCompare([]byte("Bearer "+token), []byte(header)) == 1
}

func (a *Credentials) protect(authorize func(context.Context, connect.AnyRequest) (context.Context, bool)) connect.HandlerOption {
	interceptor := connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			authCtx, ok := authorize(ctx, req)
			if !ok {
				return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("нет доступа к уведомлениям"))
			}
			if source := sourceFrom(authCtx); source.Name != "" {
				procedure := req.Spec().Procedure
				if !slices.Contains(source.Operations, procedure[strings.LastIndex(procedure, "/")+1:]) {
					return nil, connect.NewError(connect.CodePermissionDenied, errors.New("операция недоступна источнику"))
				}
			}
			res, err := next(authCtx, req)
			if err == nil {
				return res, nil
			}
			var rpcErr *connect.Error
			if errors.As(err, &rpcErr) && !connect.IsWireError(err) {
				return nil, err
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			a.log.Error("notification request failed", "procedure", req.Spec().Procedure, "code", connect.CodeOf(err))
			return nil, connect.NewError(connect.CodeInternal, errors.New("не удалось выполнить операцию"))
		}
	})
	return connect.WithInterceptors(interceptor)
}

func (a *Credentials) Portal() connect.HandlerOption {
	return a.protect(func(ctx context.Context, r connect.AnyRequest) (context.Context, bool) {
		id := r.Header().Get("X-Notification-User")
		return withUser(ctx, id), validUUID(id) && matches(a.portal, r.Header().Get("Authorization"))
	})
}

func (a *Credentials) Publisher() connect.HandlerOption {
	return a.protect(func(ctx context.Context, r connect.AnyRequest) (context.Context, bool) {
		for _, s := range a.sources {
			if matches(s.Token, r.Header().Get("Authorization")) {
				s.Token = ""
				return withSource(ctx, s), true
			}
		}
		return ctx, false
	})
}

func (a *Credentials) Legacy() connect.HandlerOption {
	return a.protect(func(ctx context.Context, r connect.AnyRequest) (context.Context, bool) {
		return ctx, matches(a.legacy, r.Header().Get("Authorization"))
	})
}
