package notification

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/golang-jwt/jwt/v5"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	"dvgmu/api/internal/auth"
	"fesmu/authsession"
	"fesmu/contract/notification/service"
	api "fesmu/contract/notification/service/serviceconnect"
)

const account = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

func testSession(t *testing.T) (*auth.Interceptor, string) {
	t.Helper()
	key, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, jwt.RegisteredClaims{
		Subject: account, Issuer: "auth-service", Audience: jwt.ClaimStrings{"fesmu"},
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute)),
	})
	token.Header["kid"] = "test"
	session, err := token.SignedString(privateKey)
	if err != nil {
		t.Fatal(err)
	}
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{
			{"kid": "test", "kty": "OKP", "crv": "Ed25519", "x": base64.RawURLEncoding.EncodeToString(key)},
		}})
	}))
	t.Cleanup(jwks.Close)
	return auth.NewInterceptor(authsession.NewJWKS(jwks.URL), "auth-service", "fesmu", "fesmu_at"), session
}

func TestGatewayUsesOnlySessionIdentity(t *testing.T) {
	interceptor, session := testSession(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !slices.Equal(r.Header.Values("X-Notification-User"), []string{account}) ||
			!slices.Equal(r.Header.Values("Authorization"), []string{"Bearer internal"}) ||
			r.Header.Get("Cookie") != "" || r.Header.Get("X-Notification-Source") != "" || r.Header.Get("X-Notification-Account") != "" {
			t.Error("upstream received untrusted identity")
		}
		if body, err := io.ReadAll(r.Body); err != nil || string(body) != "{}" || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Connect-Protocol-Version") != "1" {
			t.Error("Connect payload was not preserved")
		}
		w.Header().Set("Test-Path", r.URL.Path)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	mux := http.NewServeMux()
	names := New(upstream.URL, "internal", interceptor).Mount(mux)
	if !slices.Equal(names, []string{api.NotificationInboxServiceName, api.NotificationCampaignServiceName}) {
		t.Fatalf("unexpected services: %v", names)
	}
	for _, name := range names {
		descriptor, err := protoregistry.GlobalFiles.FindDescriptorByName(protoreflect.FullName(name))
		if err != nil {
			t.Fatal(err)
		}
		methods := descriptor.(protoreflect.ServiceDescriptor).Methods()
		for i := range methods.Len() {
			path := "/" + name + "/" + string(methods.Get(i).Name())
			for _, cookie := range []string{"", "invalid", session} {
				r := httptest.NewRequest(http.MethodPost, path, strings.NewReader("{}"))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Connect-Protocol-Version", "1")
				r.Header.Set("X-Notification-User", "other")
				r.Header.Add("X-Notification-User", "another")
				r.Header.Set("X-Notification-Source", "other")
				if name == api.NotificationCampaignServiceName {
					r.Header.Set("X-Notification-Account", account)
				}
				r.Header.Set("Authorization", "Bearer other")
				r.Header.Set("Connection", "Authorization, X-Notification-User")
				if cookie != "" {
					r.AddCookie(&http.Cookie{Name: "fesmu_at", Value: cookie})
				}
				w := httptest.NewRecorder()
				mux.ServeHTTP(w, r)
				if cookie == session {
					if w.Code != http.StatusNoContent || w.Header().Get("Test-Path") != path || w.Header().Get("Cache-Control") != "private, no-store" {
						t.Errorf("%s: wrong proxy response, status %d", path, w.Code)
					}
				} else if w.Code != http.StatusUnauthorized {
					t.Errorf("%s: invalid session got %d", path, w.Code)
				}
			}
		}
	}
	for _, path := range []string{
		api.NotificationServiceNotificationSendProcedure,
		api.NotificationPublisherServicePublishProcedure,
		api.NotificationPublisherServicePublishBatchProcedure,
		api.NotificationPublisherServiceResolveProcedure,
		api.NotificationPublisherServiceGetDeliveryStatusProcedure,
		"/" + api.NotificationInboxServiceName + "/Unknown",
		"/" + api.NotificationCampaignServiceName + "/Unknown",
	} {
		r := httptest.NewRequest(http.MethodPost, path, nil)
		r.AddCookie(&http.Cookie{Name: "fesmu_at", Value: session})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != http.StatusNotFound {
			t.Errorf("%s: got %d, want 404", path, w.Code)
		}
	}
}

func TestGatewayRejectsStaleAccount(t *testing.T) {
	interceptor, session := testSession(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("stale browser tab reached upstream")
	}))
	defer upstream.Close()
	mux := http.NewServeMux()
	New(upstream.URL, "internal", interceptor).Mount(mux)
	gateway := httptest.NewServer(mux)
	defer gateway.Close()

	client := api.NewNotificationInboxServiceClient(gateway.Client(), gateway.URL)
	req := connect.NewRequest(&service.NoticeKey{Id: 1})
	req.Header().Set("Cookie", "fesmu_at="+session)
	req.Header().Set("X-Notification-Account", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
	_, err := client.Acknowledge(t.Context(), req)
	var rpcErr *connect.Error
	if !errors.As(err, &rpcErr) || rpcErr.Code() != connect.CodeFailedPrecondition || rpcErr.Message() != "Аккаунт изменился" {
		t.Fatalf("unexpected account mismatch response: %v", err)
	}
}

func TestGatewayRequiresConfiguration(t *testing.T) {
	interceptor := auth.NewInterceptor(nil, "issuer", "audience", "session")
	for _, module := range []*Module{
		New("", "token", interceptor),
		New("http://unused.invalid", " ", interceptor),
		New("http://unused.invalid", "token", nil),
	} {
		if names := module.Mount(http.NewServeMux()); len(names) != 0 {
			t.Errorf("mounted with incomplete configuration: %v", names)
		}
	}
}
