package main

import (
	"context"
	"dvgmu/salaria/internal/auth"
	"dvgmu/salaria/internal/salaria"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"log"
	"net/http"
	"os"
	"time"
)

func main() {
	secret := os.Getenv("GATEWAY_SHARED_SECRET")
	importDSN := os.Getenv("SALARIA_IMPORT_DSN")
	if importDSN == "" {
		cfg, err := pgx.ParseConfig("user=salaria_writer")
		if err != nil {
			log.Fatal("invalid database configuration")
		}
		cfg.Password = os.Getenv("SALARIA_WRITER_PASSWORD")
		importDSN = stdlib.RegisterConnConfig(cfg)
	}
	if len(os.Getenv("MDM_PAYROLL_TOKEN")) < 32 {
		log.Fatal("MDM_PAYROLL_TOKEN requires 32 characters")
	}
	m := salaria.New(os.Getenv("SALARIA_DSN"), importDSN, os.Getenv("MDM_URL"), os.Getenv("MDM_PAYROLL_TOKEN"), os.Getenv("MDM_INTERNAL_SERVICE_TOKEN"))
	if m == nil || len(secret) < 32 {
		log.Fatal("missing Salaria configuration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if m.Ready(ctx) != nil {
		log.Fatal("Salaria database unavailable")
	}
	mux := http.NewServeMux()
	m.Mount(mux)
	go m.RunInbox(context.Background())
	server := http.Server{Addr: ":4000", Handler: auth.Gateway(secret, mux), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 90 * time.Second}
	log.Fatal(server.ListenAndServe())
}
