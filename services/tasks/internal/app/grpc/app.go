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
	"dvgmu/tasks/internal/config"
	"fesmu/contract/tasks/service/serviceconnect"
)

type App struct {
	log        *slog.Logger
	httpServer *http.Server
	port       int
}

func New(
	log *slog.Logger,
	ping func(context.Context) error,
	cfg *config.Config,
	directions serviceconnect.DirectionServiceHandler,
	catalog serviceconnect.CatalogServiceHandler,
	statuses serviceconnect.StatusServiceHandler,
	priorities serviceconnect.PriorityServiceHandler,
	forms serviceconnect.ServiceFormServiceHandler,
	settings serviceconnect.ServiceSettingsServiceHandler,
	routes serviceconnect.ServiceRoutesServiceHandler,
	queues serviceconnect.QueueServiceHandler,
	tasks serviceconnect.TaskServiceHandler,
	queueAccess serviceconnect.QueueAccessServiceHandler,
	directionAccess serviceconnect.DirectionAccessServiceHandler,
) *App {
	mux := http.NewServeMux()
	queuePath, queueHandler := serviceconnect.NewQueueServiceHandler(queues)
	settingsPath, settingsHandler := serviceconnect.NewServiceSettingsServiceHandler(settings)
	if cfg.Env == "local" {
		mux.Handle(serviceconnect.NewDirectionServiceHandler(directions))
		mux.Handle(serviceconnect.NewCatalogServiceHandler(catalog))
		mux.Handle(serviceconnect.NewStatusServiceHandler(statuses))
		mux.Handle(serviceconnect.NewPriorityServiceHandler(priorities))
		mux.Handle(serviceconnect.NewServiceFormServiceHandler(forms))
		mux.Handle(settingsPath, settingsHandler)
		mux.Handle(serviceconnect.NewServiceRoutesServiceHandler(routes))
		mux.Handle(queuePath, queueHandler)
	} else if tasks != nil {
		mux.Handle(serviceconnect.QueueServiceListMyQueuesProcedure, queueHandler)
		mux.Handle(serviceconnect.QueueServiceGetReviewQueueProcedure, queueHandler)
		mux.Handle(serviceconnect.QueueServiceUpdateReviewQueueProcedure, queueHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceGetStartTaskTransitionProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceGetServiceSlaProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceUpdateServiceSlaProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceGetResultDisputeSettingsProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceUpdateResultDisputeSettingsProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceGetResultReviewSettingsProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceUpdateResultReviewSettingsProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceGetClarificationTransitionProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceUpdateClarificationTransitionProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceGetCompleteTaskTransitionProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceUpdateStartTaskTransitionProcedure, settingsHandler)
		mux.Handle(serviceconnect.ServiceSettingsServiceUpdateCompleteTaskTransitionProcedure, settingsHandler)
	}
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
