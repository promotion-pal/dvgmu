package grpc

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/config"
	"fesmu/contract/tasks/service/serviceconnect"
)

type App struct {
	log        *slog.Logger
	httpServer *http.Server
	port       int
}

type CatalogHandlers struct {
	Services  serviceconnect.CatalogServiceHandler
	Templates serviceconnect.DocumentTemplateServiceHandler
}

func New(
	log *slog.Logger,
	ping func(context.Context) error,
	cfg *config.Config,
	applicant *access.ApplicantResolver,
	directions serviceconnect.DirectionServiceHandler,
	catalog CatalogHandlers,
	statuses serviceconnect.StatusServiceHandler,
	priorities serviceconnect.PriorityServiceHandler,
	forms serviceconnect.ServiceFormServiceHandler,
	settings serviceconnect.ServiceSettingsServiceHandler,
	routes serviceconnect.ServiceRoutesServiceHandler,
	queues serviceconnect.QueueServiceHandler,
	tasks serviceconnect.TaskServiceHandler,
	queueAccess serviceconnect.QueueAccessServiceHandler,
	directionAccess serviceconnect.DirectionAccessServiceHandler,
	groups http.Handler,
	certificates http.Handler,
	certificateDocument http.Handler,
 journal serviceconnect.CertificateServiceHandler,
 mounts ...func(*http.ServeMux),
) *App {
	mux := http.NewServeMux()
	for _, mount := range mounts {
		mount(mux)
	}
 if journal!=nil { mux.Handle(serviceconnect.NewCertificateServiceHandler(journal)) }
	mux.Handle("/task-group-access", groups)
	mux.Handle("POST /internal/certificate-orders", certificates)
	mux.Handle("POST /internal/certificate-orders/pickup", certificates)
	mux.Handle("POST /internal/certificate-orders/ready", certificates)
	mux.Handle("POST /internal/certificate-orders/refusal", certificates)
	for _, path := range []string{"/internal/certificate-orders/study-document","/internal/certificate-orders/enrollment-document"} {
 mux.Handle("GET "+path,certificateDocument)
 mux.Handle("POST "+path,certificateDocument)
 }
 mux.Handle("GET /internal/certificate-orders/catalog", certificateDocument)
	mux.Handle("GET /internal/certificate-orders/document", certificateDocument)
	mux.Handle("POST /internal/certificate-orders/document", certificateDocument)
	catalogAuth := connect.WithInterceptors(catalogAuthorization(applicant))
	mux.Handle(serviceconnect.NewDirectionServiceHandler(directions, catalogAuth))
	mux.Handle(serviceconnect.NewCatalogServiceHandler(catalog.Services, catalogAuth))
	mux.Handle(serviceconnect.NewDocumentTemplateServiceHandler(catalog.Templates, catalogAuth, connect.WithReadMaxBytes(1<<20)))
	mux.Handle(serviceconnect.NewStatusServiceHandler(statuses, catalogAuth))
	mux.Handle(serviceconnect.NewPriorityServiceHandler(priorities, catalogAuth))
	mux.Handle(serviceconnect.NewServiceFormServiceHandler(forms, catalogAuth))
	mux.Handle(serviceconnect.NewServiceRoutesServiceHandler(routes, catalogAuth))
	mux.Handle(serviceconnect.NewQueueServiceHandler(queues, catalogAuth))
	_, protectedSettings := serviceconnect.NewServiceSettingsServiceHandler(settings, catalogAuth)
	mux.Handle(serviceconnect.ServiceSettingsServiceListAvailableRoomsProcedure, protectedSettings)
	mux.Handle(serviceconnect.ServiceSettingsServiceGetServiceSettingsProcedure, protectedSettings)
	mux.Handle(serviceconnect.ServiceSettingsServiceUpdateServiceSettingsProcedure, protectedSettings)
	mux.Handle(serviceconnect.NewServiceSettingsServiceHandler(settings))

	if tasks != nil {
		mux.Handle(serviceconnect.NewTaskServiceHandler(tasks, connect.WithReadMaxBytes(8<<20)))
	}
	if queueAccess != nil {
		mux.Handle(serviceconnect.NewQueueAccessServiceHandler(queueAccess))
	}
	if directionAccess != nil {
		mux.Handle(serviceconnect.NewDirectionAccessServiceHandler(directionAccess))
	}
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), cfg.GRPC.Timeout)
		defer cancel()
		if err := ping(ctx); err != nil {
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})

	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true)
	return &App{
		log: log,
		httpServer: &http.Server{
			Addr:              net.JoinHostPort(cfg.GRPC.Host, strconv.Itoa(cfg.GRPC.Port)),
			Handler:           mux,
			ReadHeaderTimeout: cfg.GRPC.Timeout,
			Protocols:         protocols,
		},
		port: cfg.GRPC.Port,
	}
}

func (a *App) MustRun() {
	if err := a.Run(); err != nil {
		panic(err)
	}
}

func (a *App) Run() error {
	a.log.Info("tasks HTTP server started", slog.Int("port", a.port))
	if err := a.httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("run tasks HTTP server: %w", err)
	}
	return nil
}

func (a *App) Stop() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := a.httpServer.Shutdown(ctx); err != nil {
		a.log.Error("tasks server shutdown failed", slog.String("error", err.Error()))
	}
}
