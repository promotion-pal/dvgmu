package app

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"dvgmu/facilities"
	"dvgmu/facilities/internal/config"
	"dvgmu/facilities/internal/inventory"
	inventoryStorage "dvgmu/facilities/internal/inventory/storage"
	"dvgmu/facilities/internal/rooms"
	facilitiesconnect "fesmu/contract/facilities/service/serviceconnect"
	inventoryconnect "fesmu/contract/fesmu/service/v1/servicev1connect"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
)

func Run(ctx context.Context, cfg config.Config, log *slog.Logger) error {
	db, err := gorm.Open(postgres.Open(cfg.Database.DSN()), &gorm.Config{
		TranslateError: true, DisableAutomaticPing: true, Logger: logger.Discard,
	})
	if err != nil {
		return errors.New("open facilities database")
	}
	sqlDB, err := db.DB()
	if err != nil {
		return fmt.Errorf("obtain database pool: %w", err)
	}
	defer sqlDB.Close()
	sqlDB.SetMaxOpenConns(20)
	sqlDB.SetMaxIdleConns(5)

	migrationFiles, err := fs.Sub(facilities.MigrationsFS, "migrations")
	if err != nil {
		return fmt.Errorf("open migrations: %w", err)
	}
	migrations, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrationFiles)
	if err != nil {
		return fmt.Errorf("initialize migrations: %w", err)
	}
	startup, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if err := sqlDB.PingContext(startup); err != nil {
		return errors.New("connect to facilities database")
	}
	if _, err := migrations.Up(startup); err != nil {
		return fmt.Errorf("apply migrations: %w", err)
	}

	path, handler := facilitiesconnect.NewRoomServiceHandler(rooms.New(db),
		connect.WithInterceptors(rooms.Authenticate(cfg.ReadToken, cfg.InternalToken)),
		connect.WithReadMaxBytes(1<<20),
	)
	mdmHTTP := &http.Client{Timeout: 5 * time.Second}
	internalMDM := connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("X-Internal-Service-Token", cfg.MDMInternalToken)
			return next(ctx, req)
		}
	})
	mdmClient := mdmconnect.NewUserServiceClient(mdmHTTP, cfg.MDMURL, connect.WithInterceptors(internalMDM))
	store := inventoryStorage.InventoryStorageNew(db)
	inventoryService := inventory.NewInventoryService(log, store, store,
		inventoryStorage.NewInventoryRooms("http://127.0.0.1:"+strconv.Itoa(cfg.Port), cfg.InternalToken),
		inventory.NewInventoryDirectory(mdmClient))
	inventoryPath, inventoryHandler := inventoryconnect.NewInventoryServiceHandler(inventory.InventoryNewController(inventoryService),
		connect.WithInterceptors(inventory.Authenticate(cfg.ReadToken, cfg.InternalToken)),
		connect.WithReadMaxBytes(1<<20),
	)
	mux := http.NewServeMux()
	mux.Handle(path, handler)
	plan := mapHandler(cfg)
	mux.Handle("GET /map", plan)
	mux.Handle("GET /map/plan", plan)
	mux.Handle(inventoryPath, inventoryHandler)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		ping, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := sqlDB.PingContext(ping); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})

	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true)
	server := &http.Server{
		Addr: ":" + strconv.Itoa(cfg.Port), Handler: mux, Protocols: protocols,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second,
		IdleTimeout: 60 * time.Second,
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	listener, err := net.Listen("tcp", server.Addr)
	if err != nil {
		return fmt.Errorf("listen for facilities requests: %w", err)
	}
	log.Info("facilities started", "port", cfg.Port)
	exited := make(chan error, 1)
	go func() {
		exited <- server.Serve(listener)
	}()
	select {
	case err := <-exited:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return server.Shutdown(shutdown)
	}
}
