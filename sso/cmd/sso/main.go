package main

import (
	"errors"
	"log"
	"net/http"
	"time"

	"dvgmu/sso/internal/adfs"
	"dvgmu/sso/internal/config"
	"dvgmu/sso/internal/directory"
	"dvgmu/sso/internal/samlidp"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}
	adfsClient, err := adfs.NewClient(cfg.ADFS)
	if err != nil {
		log.Fatal(err)
	}
	if !adfsClient.VerifiesSignature() {
		log.Print("WARNING: AD FS assertion XML signature verification is disabled because AUTH_IDP_ADFS_SIGNING_CERT_FILE is empty")
	}
	if adfsClient.SkipsTLSVerification() {
		log.Print("WARNING: AD FS TLS certificate verification is disabled; prefer AUTH_IDP_ADFS_CA_CERT_FILE")
	}
	var upnResolver directory.UPNResolver
	if cfg.SAML.NameIDSource == "upn" {
		upnResolver = directory.NewLDAP(cfg.Directory)
	}
	idp, err := samlidp.New(cfg.SAML, adfsClient, upnResolver)
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /saml/idp/metadata", idp.ServeMetadata)
	mux.HandleFunc("GET /saml/idp/sso", idp.ServeSSO)
	mux.HandleFunc("POST /saml/idp/sso", idp.ServeSSO)

	server := &http.Server{
		Addr:              cfg.ListenAddress,
		Handler:           limitBodies(securityHeaders(mux)),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Printf("Yandex SAML IdP listening on %s", cfg.ListenAddress)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func limitBodies(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		}
		next.ServeHTTP(w, r)
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}
