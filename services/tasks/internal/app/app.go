package app

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"os"
	"time"
	_ "time/tzdata"

	"dvgmu/tasks"
	"dvgmu/tasks/internal/access"
	grpcapp "dvgmu/tasks/internal/app/grpc"
	"dvgmu/tasks/internal/config"
	"dvgmu/tasks/internal/facilities"
	taskgrpc "dvgmu/tasks/internal/grpc"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"fesmu/authsession"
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
	var requireAdmin func(context.Context, http.Header) error
	var requireActiveUser func(context.Context, string) error
	if cfg.Auth.JWKSURL != "" || cfg.Auth.MDMURL != "" {
		if cfg.Auth.JWKSURL == "" || cfg.Auth.MDMURL == "" {
			panic("tasks authenticated APIs require both TASKS_AUTH_JWKS_URL and TASKS_MDM_URL")
		}
		keys := authsession.NewJWKS(cfg.Auth.JWKSURL)
		verifier := authsession.NewVerifier(keys, cfg.Auth.Issuer, cfg.Auth.Audience, cfg.Auth.CookieName)
		httpClient := &http.Client{Timeout: 5 * time.Second}
		mdm := mdmconnect.NewUserServiceClient(httpClient, cfg.Auth.MDMURL)
		directory := mdmconnect.NewUserDirectoryServiceClient(httpClient, cfg.Auth.MDMURL)
		applicant = access.NewApplicantResolver(verifier, mdm, directory, log)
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
	groups := &groupAccess{active: requireActiveUser, db: db, url: cfg.Auth.MDMURL, token: os.Getenv("MDM_GROUPS_TOKEN")}
	if applicant != nil {
		groups.resolve = applicant.Resolve
	}
	certificateToken := os.Getenv("CERTIFICATE_TASK_TOKEN")
	return &App{db: sqlDB, groups: groups, taskStore: taskStore, log: log, GRPCServer: grpcapp.New(log, sqlDB.PingContext, cfg, applicant, directions, catalog, statuses, priorities, forms, settings, routes, queues, taskHandler, queueAccessHandler, directionAccessHandler, groups, certificateIntake(db, taskService, applicant, certificateToken, log), studyCertificateDocument(db, templates, certificateToken, log))}
}
