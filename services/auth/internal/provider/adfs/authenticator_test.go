package adfs

import (
	"context"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestClientAuthenticateRequestsOnlyCredentialValidation(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("method = %s, want POST", r.Method)
		}
		body, _ := io.ReadAll(r.Body)
		request := string(body)
		for _, want := range []string{"person&lt;test&gt;", "p&amp;ss", "urn:fesmu:staff"} {
			if !strings.Contains(request, want) {
				t.Errorf("request body missing %q", want)
			}
		}
		w.Write([]byte(`<s:Envelope xmlns:s="urn:soap"><s:Body><Assertion xmlns="urn:saml"/></s:Body></s:Envelope>`))
	}))
	defer server.Close()

	client, err := NewClient(server.URL, "urn:fesmu:staff", time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if err := client.Authenticate(context.Background(), "person<test>", "p&ss"); err != nil {
		t.Fatalf("Authenticate: %v", err)
	}
}

func TestClientAuthenticateMapsFaultToInvalidCredentials(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`<s:Envelope xmlns:s="urn:soap"><s:Body><s:Fault><s:Code>FailedAuthentication</s:Code></s:Fault></s:Body></s:Envelope>`))
	}))
	defer server.Close()

	client, err := NewClient(server.URL, "urn:fesmu:staff", time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if err := client.Authenticate(context.Background(), "person", "wrong"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("Authenticate error = %v, want invalid credentials", err)
	}
}

func TestMockRequiresConfiguredPassword(t *testing.T) {
	mock := Mock{Password: "local-test-password"}
	if err := mock.Authenticate(context.Background(), "staff@fesmu.ru", "local-test-password"); err != nil {
		t.Fatalf("valid local credentials rejected: %v", err)
	}
	if err := mock.Authenticate(context.Background(), "staff@fesmu.ru", "wrong"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("invalid credentials error = %v", err)
	}
}

func TestClientAuthenticateWithAdditionalTrustedCA(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte(`<s:Envelope xmlns:s="urn:soap"><s:Body><Assertion xmlns="urn:saml"/></s:Body></s:Envelope>`))
	}))
	defer server.Close()

	caFile := t.TempDir() + "/adfs-ca.pem"
	certificatePEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw})
	if err := os.WriteFile(caFile, certificatePEM, 0600); err != nil {
		t.Fatal(err)
	}
	client, err := NewClientWithCA(server.URL, "urn:fesmu:staff", time.Second, caFile)
	if err != nil {
		t.Fatal(err)
	}
	if err := client.Authenticate(context.Background(), "staff@fesmu.ru", "domain-password"); err != nil {
		t.Fatalf("Authenticate with trusted CA: %v", err)
	}
}

func TestClientAuthenticateUsesConfiguredDomainUPN(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if !strings.Contains(string(body), "<o:Username>staff@dvgmu.local</o:Username>") {
			t.Error("request does not contain the expected domain UPN")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Write([]byte(`<s:Envelope xmlns:s="urn:soap"><s:Body><Assertion xmlns="urn:saml"/></s:Body></s:Envelope>`))
	}))
	defer server.Close()

	client, err := NewClientWithTLS(server.URL, "urn:fesmu:staff", time.Second, "", false, "dvgmu.local")
	if err != nil {
		t.Fatal(err)
	}
	if err := client.Authenticate(context.Background(), "staff@fesmu.ru", "domain-password"); err != nil {
		t.Fatalf("Authenticate: %v", err)
	}
}
