package app

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"os"
	"time"
	_ "time/tzdata"

	"connectrpc.com/connect"
	"dvgmu/tasks"
	"dvgmu/tasks/internal/access"
	grpcapp "dvgmu/tasks/internal/app/grpc"
	"dvgmu/tasks/internal/config"
	"dvgmu/tasks/internal/facilities"
	taskgrpc "dvgmu/tasks/internal/grpc"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	"fesmu/contract/tasks/service/serviceconnect"
	"github.com/pressly/goose/v3"
)

type App struct {
	db         *sql.DB
	groups     *groupAccess
	GRPCServer *grpcapp.App
	taskStore  *storage.TaskStorage
	log        *slog.Logger
}

func New(log *slog.Logger, cfg *config.Config) *App {
	db, err := storage.New(cfg.Database, log)
	if err != nil {
		panic(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		panic(err)
	}
	if err := goose.SetDialect("postgres"); err != nil {
		panic(err)
	}
	goose.SetBaseFS(tasks.MigrationsFS)
	log.Info("running task database migrations")
	if err := goose.Up(sqlDB, "db/migrations/task"); err != nil {
		panic(err)
	}
	log.Info("task database migrations applied")

	taskStore := storage.NewTaskStorage(db)
	if token := os.Getenv("ROOM_CALENDAR_TOKEN"); token != "" {
		url := os.Getenv("TASKS_SCHEDULA_URL")
		if url == "" || len(token) < 32 {
			panic("room calendar requires TASKS_SCHEDULA_URL and a shared token of at least 32 bytes")
		}
		taskStore.ConfigureCalendar(url, token)
	}
	directionStore := storage.NewDirectionStorage(db)
	directions := taskgrpc.NewDirectionController(service.NewDirectionService(directionStore), log)
	var rooms service.RoomDirectory
	if cfg.Facilities.URL != "" || cfg.Facilities.ReadToken != "" {
		client, err := facilities.NewClient(cfg.Facilities.URL, cfg.Facilities.ReadToken)
		if err != nil {
			panic(err)
		}
		rooms = client
	}
	statuses := taskgrpc.NewStatusController(service.NewStatusService(storage.NewStatusStorage(db)), log)
	priorities := taskgrpc.NewPriorityController(service.NewPriorityService(storage.NewPriorityStorage(db)), log)
	forms := taskgrpc.NewServiceFormController(service.NewServiceFormService(storage.NewServiceFormStorage(db)), log)
	routes := taskgrpc.NewServiceRoutesController(service.NewServiceRoutesService(storage.NewServiceRoutesStorage(db)), log)
	queueStore := storage.NewQueueStorage(db)
	numberLocation, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		panic(err)
	}
	taskService := service.NewTaskService(taskStore, numberLocation, rooms)
	var taskHandler serviceconnect.TaskServiceHandler
	var queueAccessHandler serviceconnect.QueueAccessServiceHandler
	var directionAccessHandler serviceconnect.DirectionAccessServiceHandler
	var applicant *access.ApplicantResolver
	var mdmClient mdmconnect.UserServiceClient
	var requireAdmin func(context.Context, http.Header) error
	var requireActiveUser func(context.Context, string) error
	if cfg.Auth.GatewaySharedSecret != "" || cfg.Auth.MDMURL != "" {
		if len(cfg.Auth.GatewaySharedSecret) < 32 || cfg.Auth.MDMURL == "" {
			panic("tasks authenticated APIs require GATEWAY_SHARED_SECRET and TASKS_MDM_URL")
		}
		if cfg.Auth.MDMInternalToken == "" {
			panic("tasks authenticated APIs require TASKS_MDM_INTERNAL_TOKEN")
		}
		httpClient := &http.Client{Timeout: 5 * time.Second}
		internalMDM := connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
			return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
				req.Header().Set("X-Internal-Service-Token", cfg.Auth.MDMInternalToken)
				return next(ctx, req)
			}
		})
		mdmClient = mdmconnect.NewUserServiceClient(httpClient, cfg.Auth.MDMURL, connect.WithInterceptors(internalMDM))
		applicant = access.NewApplicantResolver(cfg.Auth.GatewaySharedSecret, mdmClient, log)
		taskStore.SetResultRenderer(service.TaskPDFRenderer{Profiles: applicant}.Render)
		requireAdmin = applicant.RequireAdmin
		requireActiveUser = applicant.RequireActiveUser
		taskHandler = taskgrpc.NewTaskController(taskService, applicant, log)
		queueAccessHandler = taskgrpc.NewQueueAccessController(service.NewQueueAccessService(queueStore, applicant.RequireActiveUser), applicant.RequireAdmin, log)
		directionAccessHandler = taskgrpc.NewDirectionAccessController(service.NewDirectionAccessService(directionStore, applicant.RequireActiveUser), applicant.RequireAdmin, log)
	}
	templates := service.DocumentTemplates{DocumentTemplates: storage.DocumentTemplates{DB: db}}
	catalog := grpcapp.CatalogHandlers{
		Services: taskgrpc.NewCatalogController(service.NewCatalogService(storage.NewServiceStorage(db), rooms), log),
		Templates: &taskgrpc.DocumentTemplateController{
			Service:   templates,
			Applicant: applicant, Log: log,
		},
	}
	settings := taskgrpc.NewServiceSettingsController(service.NewServiceSettingsService(storage.NewServiceSettingsStorage(db), rooms), requireAdmin, requireActiveUser, log)
	queues := taskgrpc.NewQueueController(service.NewQueueService(queueStore), applicant, log)
	groups := &groupAccess{active: requireActiveUser, db: db, mdm: mdmClient}
	if applicant != nil {
		groups.resolve = applicant.Resolve
	}
	certificateToken := os.Getenv("CERTIFICATE_TASK_TOKEN")
	return &App{db: sqlDB, groups: groups, taskStore: taskStore, log: log, GRPCServer: grpcapp.New(log, sqlDB.PingContext, cfg, applicant, directions, catalog, statuses, priorities, forms, settings, routes, queues, taskHandler, queueAccessHandler, directionAccessHandler, groups, certificateIntake(db, taskService, applicant, certificateToken, log), certificateDocument(templates, certificateToken, log), &certificateJournal{db:db, resolver:applicant, documents:templates, location:numberLocation, rooms:rooms}, taskStore.MountCalendar)}
}
