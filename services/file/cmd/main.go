package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"connectrpc.com/connect"
	fileassets "dvgmu/file"
	"dvgmu/file/internal/clients/mdm"
	"dvgmu/file/internal/config"
	filegrpc "dvgmu/file/internal/grpc"
	"dvgmu/file/internal/service"
	"dvgmu/file/internal/service/tableparse"
	"dvgmu/file/internal/service/userimport"
	"dvgmu/file/internal/storage"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	"fesmu/contract/interservice"
	"fesmu/contract/mdm/service/serviceconnect"
	"github.com/pressly/goose/v3"
	"golang.org/x/net/http2"
	"golang.org/x/net/http2/h2c"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg := config.MustLoad()
	db, err := storage.Open(storage.DatabaseConfig{Host: cfg.Database.Host, Port: cfg.Database.Port, User: cfg.Database.User, Password: cfg.Database.Password, Name: cfg.Database.Name, SSLMode: cfg.Database.SSLMode}, log)
	if err != nil {
		log.Error("file service startup failed", "error", err)
		os.Exit(1)
	}
	sqlDB, err := db.DB()
	if err != nil {
		log.Error("file service startup failed", "error", err)
		os.Exit(1)
	}
	if err = goose.SetDialect("postgres"); err == nil {
		goose.SetBaseFS(fileassets.Assets)
		err = goose.Up(sqlDB, "db/migrations")
	}
	if err != nil {
		log.Error("file service migrations failed", "error", err)
		os.Exit(1)
	}
	repo := storage.NewRepository(db)
	httpClient := interservice.NewHTTPClient(cfg.GRPC.Timeout)
	mdmClient := mdm.New(
		serviceconnect.NewUserServiceClient(httpClient, cfg.MDMURL, interservice.GRPCOption()),
		cfg.InternalToken,
		cfg.GatewaySecret,
	)
	svc := service.New(repo, mdmClient, fileassets.Assets, cfg.StoragePath)
	controller := filegrpc.New(svc, repo, cfg.GatewaySecret, cfg.InternalToken)
	path, handler := fileconnect.NewFileServiceHandler(controller, connect.WithReadMaxBytes(21<<20), connect.WithSendMaxBytes(21<<20))
	mux := http.NewServeMux()
	mux.Handle(path, handler)
	renderPath, renderHandler := fileconnect.NewFilesServiceHandler(controller, connect.WithReadMaxBytes(8<<20), connect.WithSendMaxBytes(5<<20))
	mux.Handle(renderPath, renderHandler)
	tableParser := filegrpc.NewTableParserController(tableparse.New(), cfg.GatewaySecret)
	tableParserPath, tableParserHandler := fileconnect.NewTableParserServiceHandler(
		tableParser,
		connect.WithReadMaxBytes(21<<20),
		connect.WithSendMaxBytes(64<<20),
	)
	mux.Handle(tableParserPath, tableParserHandler)
	userImport := filegrpc.NewUserImportController(userimport.New(tableparse.New(), mdmClient, svc), cfg.GatewaySecret)
	userImportPath, userImportHandler := fileconnect.NewUserImportServiceHandler(
		userImport,
		connect.WithReadMaxBytes(21<<20),
		connect.WithSendMaxBytes(64<<20),
	)
	mux.Handle(userImportPath, userImportHandler)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	server := &http.Server{Addr: ":" + itoa(cfg.GRPC.Port), Handler: h2c.NewHandler(mux, &http2.Server{}), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		log.Info("File service started", "port", cfg.GRPC.Port)
		if e := server.ListenAndServe(); e != nil && e != http.ErrServerClosed {
			log.Error("File service stopped", "error", e)
			os.Exit(1)
		}
	}()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, syscall.SIGINT)
	<-sig
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = server.Shutdown(ctx)
}

func itoa(v int) string {
	if v == 0 {
		return "0"
	}
	b := make([]byte, 0, 10)
	for v > 0 {
		b = append([]byte{byte('0' + v%10)}, b...)
		v /= 10
	}
	return string(b)
}
