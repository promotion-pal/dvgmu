package grpc

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"connectrpc.com/grpcreflect"
	"dvgmu/control/internal/grpc"
	"fesmu/contract/control/service/serviceconnect"
	"github.com/rs/cors"
	"golang.org/x/net/http2"
	"golang.org/x/net/http2/h2c"
)

type App struct {
	log    *slog.Logger
	server *http.Server
	port   int
}

func New(log *slog.Logger, controller *grpc.ContentController, port int, allowedOrigins []string) *App {
	mux := http.NewServeMux()
	path, handler := serviceconnect.NewContentServiceHandler(controller)
	mux.Handle(path, handler)
	reflector := grpcreflect.NewStaticReflector(serviceconnect.ContentServiceName)
	mux.Handle(grpcreflect.NewHandlerV1(reflector))
	mux.Handle(grpcreflect.NewHandlerV1Alpha(reflector))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	return &App{log: log, port: port, server: &http.Server{Addr: fmt.Sprintf(":%d", port), Handler: cors.New(cors.Options{AllowedOrigins: allowedOrigins, AllowedMethods: []string{"POST", "OPTIONS"}, AllowedHeaders: []string{"Content-Type", "Connect-Protocol-Version", "Connect-Timeout-Ms", "Grpc-Timeout", "X-Grpc-Web", "X-User-Agent"}, ExposedHeaders: []string{"Grpc-Status", "Grpc-Message", "Grpc-Status-Details-Bin"}}).Handler(h2c.NewHandler(mux, &http2.Server{})), ReadHeaderTimeout: 5 * time.Second}}
}

func (a *App) Run() error {
	a.log.Info("control Connect RPC server started", slog.Int("port", a.port))
	if err := a.server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("run control server: %w", err)
	}
	return nil
}

func (a *App) Stop() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := a.server.Shutdown(ctx); err != nil {
		a.log.Error("control server shutdown failed", slog.String("error", err.Error()))
	}
}
