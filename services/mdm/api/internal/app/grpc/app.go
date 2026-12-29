package grpc

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"connectrpc.com/grpcreflect"
	"github.com/rs/cors"
	"golang.org/x/net/http2"
	"golang.org/x/net/http2/h2c"

	"dvgmu/api/internal/grpc"
	"fesmu/contract/mdm/service/serviceconnect"
)

type App struct {
	log        *slog.Logger
	httpServer *http.Server
	port       int
}

func New(
	log *slog.Logger,
	userHandler *grpc.UserHandler,
	userLinkHandler *grpc.UserLinkHandler,
	allowedOrigins []string,
	port int,
	groups http.Handler,
	payroll *grpc.PayrollDirectory,
	directoryHandlers ...*grpc.UserDirectoryHandler,
) *App {
	mux := http.NewServeMux()
	mux.Handle("/internal/v1/groups", groups)
	payrollPath, payrollHandler := serviceconnect.NewPayrollDirectoryServiceHandler(payroll, connect.WithReadMaxBytes(4<<20))
	mux.Handle(payrollPath, payrollHandler)
	mux.Handle("/internal/v1/groups/", groups)
	if len(directoryHandlers) > 0 && directoryHandlers[0] != nil {
		path, handler := serviceconnect.NewUserDirectoryServiceHandler(directoryHandlers[0])
		mux.Handle(path, handler)
		mux.HandleFunc("GET /users", directoryHandlers[0].QueryHTTP)
	}

	corsHandler := cors.New(cors.Options{
		AllowedOrigins: allowedOrigins,
		AllowedMethods: []string{
			"GET", "POST", "OPTIONS", "PUT", "DELETE",
		},
		AllowedHeaders: []string{
			"Connect-Protocol-Version",
			"Content-Type",
			"Authorization",
			"Cookie",
			"X-Grpc-Web",
			"X-User-Agent",
		},
		ExposedHeaders: []string{
			"Connect-Content-Encoding",
			"Connect-Accept-Encoding",
			"Grpc-Status",
			"Grpc-Message",
		},
		AllowCredentials: true,
	})

	userPath, userConnectHandler := serviceconnect.NewUserServiceHandler(userHandler)
	mux.Handle(userPath, userConnectHandler)

	userLinkPath, userLinkConnectHandler := serviceconnect.NewUserLinkServiceHandler(userLinkHandler)
	mux.Handle(userLinkPath, userLinkConnectHandler)

	reflector := grpcreflect.NewStaticReflector(
		serviceconnect.UserServiceName,
		serviceconnect.UserDirectoryServiceName,
		serviceconnect.UserLinkServiceName,
	)
	mux.Handle(grpcreflect.NewHandlerV1(reflector))
	mux.Handle(grpcreflect.NewHandlerV1Alpha(reflector))

	srv := &http.Server{
		Addr:    fmt.Sprintf(":%d", port),
		Handler: corsHandler.Handler(h2c.NewHandler(mux, &http2.Server{})),
	}

	return &App{
		log:        log,
		httpServer: srv,
		port:       port,
	}
}

func (a *App) MustRun() {
	if err := a.Run(); err != nil {
		panic(err)
	}
}

func (a *App) Run() error {
	const op = "grpcapp.Run"
	a.log.Info("Connect RPC (gRPC/JSON) server started", slog.Int("port", a.port))
	if err := a.httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("%s: %w", op, err)
	}
	return nil
}

func (a *App) Stop() {
	const op = "grpcapp.Stop"
	a.log.With(slog.String("op", op)).Info("stopping Connect RPC server", slog.Int("port", a.port))
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := a.httpServer.Shutdown(ctx); err != nil {
		a.log.Error("server forced to shutdown", slog.String("error", err.Error()))
	}
}
