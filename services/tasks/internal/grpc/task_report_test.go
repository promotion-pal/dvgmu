package grpc

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
)

func TestTripReportWorkflow(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	author, dispatcher, approver, reviewer, outsider := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	direction := models.Direction{Code: "trips", Name: "Командировки"}
	must(db.Create(&direction).Error)
	for _, code := range []string{"trip-approval", "trip-reports"} {
		must(db.Create(&models.Queue{DirectionID: &direction.ID, Code: code, Name: code}).Error)
		must(db.Create(&models.QueueViewAccess{QueueCode: code, UserUUID: dispatcher}).Error)
	}
	must(db.Create(&models.DirectionAccess{DirectionID: direction.ID, Role: models.DirectionAssigner, UserUUID: dispatcher}).Error)
	for _, actor := range []string{approver, reviewer, outsider} {
		must(db.Create(&models.DirectionAccess{DirectionID: direction.ID, Role: models.DirectionExecutor, UserUUID: actor}).Error)
	}
	approval := models.Status{Code: "trip-approval", Name: "На согласовании"}
	waiting := models.Status{Code: "trip-report", Name: "Ожидает отчёта"}
	closed := models.Status{Code: "trip-done", Name: "Отчёт принят", Terminal: true}
	must(db.Create(&approval).Error)
	must(db.Create(&waiting).Error)
	must(db.Create(&closed).Error)
	priority := models.Priority{Code: "trip-normal", Name: "Обычный"}
	must(db.Create(&priority).Error)
	store := storage.NewTaskStorage(db)
	tasks := service.NewTaskService(store, time.UTC, nil)
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	serviceID, err := catalog.SaveConfiguration(ctx, models.Service{
		DirectionID: direction.ID, Code: "business-trip", Name: "Командировка", Active: false, RequiredRoute: true,
	}, "", &entity.ServiceFormSchema{}, &models.ServiceSettings{InitialStatusID: approval.ID, DefaultPriorityID: priority.ID}, nil)
	must(err)
	config, _, err := catalog.GetConfiguration(ctx, serviceID)
	must(err)
	_, err = service.NewServiceRoutesService(storage.NewServiceRoutesStorage(db)).UpdateWorkflow(ctx, serviceID, 0,
		workflowStageModels(workflowStageMessages([]models.WorkflowStage{
			{Code: "approval", Name: approval.Name, StatusID: approval.ID, QueueCode: "trip-approval", ExecutorUUIDs: []string{approver},
				Actions: []models.WorkflowAction{{Code: "approve", Name: "Одобрить командировку", NextStageCode: "reports"}}},
			{Code: "reports", Name: waiting.Name, StatusID: waiting.ID, QueueCode: "trip-reports", ReportRequired: true, ExecutorUUIDs: []string{reviewer},
				Actions: []models.WorkflowAction{
					{Code: "accept", Name: "Принять отчёт", CloseStatusID: closed.ID},
					{Code: "return", Name: "Вернуть отчёт", ReturnReport: true, RequiresComment: true},
				}},
		})))
	must(err)
	enabled := true
	_, err = catalog.Update(ctx, serviceID, service.ServiceUpdate{Active: &enabled})
	must(err)
	task, err := tasks.Create(ctx, service.TaskRegistration{ServiceID: serviceID, FormVersion: config.Form.Version, Title: "Командировка", IdempotencyKey: uuid.NewString()}, author, "")
	must(err)
	resolver, authorize := testTaskAuth(t, accessProfiles{})
	controller := NewTaskController(tasks, resolver, slog.Default())
	report := &api.TaskReportUpload{Name: "report.pdf", Content: []byte("%PDF-1.4\nReport")}
	proof := &api.TaskReportUpload{Name: "receipt.pdf", Content: []byte("%PDF-1.4\nReceipt")}
	submit := func(actor string, version int64, file *api.TaskReportUpload) (*connect.Response[api.SubmitTaskReportResponse], error) {
		req := connect.NewRequest(&api.SubmitTaskReportRequest{Uuid: task.UUID, ExpectedVersion: version, Report: file, SupportingFiles: []*api.TaskReportUpload{proof}})
		authorize(req.Header(), actor)
		return controller.SubmitTaskReport(ctx, req)
	}
	get := func(actor string) *api.GetTaskReportsResponse {
		req := connect.NewRequest(&api.GetTaskReportsRequest{Uuid: task.UUID})
		authorize(req.Header(), actor)
		response, err := controller.GetTaskReports(ctx, req)
		must(err)
		return response.Msg
	}
	assign := func(actor string, version int64) {
		_, err := tasks.AssignTask(ctx, dispatcher, task.UUID, actor, version, false, "", func(context.Context, string) error { return nil })
		must(err)
	}
	checkReviews := func(actor string, want uint32) {
		t.Helper()
		for _, include := range []bool{false, true} {
			req := connect.NewRequest(&api.GetMyTaskAccessRequest{IncludeCounts: include})
			authorize(req.Header(), actor)
			response, err := controller.GetMyTaskAccess(ctx, req)
			must(err)
			if response.Msg.ReviewCount != want {
				t.Errorf("review count (include=%v): got %d, want %d", include, response.Msg.ReviewCount, want)
			}
			if include && response.Msg.CanExecute {
				list := connect.NewRequest(&api.ListAssignedTasksRequest{WorkGroup: "workflow"})
				authorize(list.Header(), actor)
				rows, err := controller.ListAssignedTasks(ctx, list)
				must(err)
				if len(rows.Msg.Tasks) != int(want) {
					t.Errorf("assigned stages: got %d, want %d", len(rows.Msg.Tasks), want)
				}
			}
		}
	}
	checkReport := func(want bool) {
		t.Helper()
		req := connect.NewRequest(&api.ListMyTasksRequest{Completed: new(bool), Search: task.Number, ServiceId: &serviceID})
		authorize(req.Header(), author)
		response, err := controller.ListMyTasks(ctx, req)
		must(err)
		if len(response.Msg.Tasks) != 1 || (response.Msg.Tasks[0].Action == api.ApplicantAction_APPLICANT_ACTION_REPORT) != want || get(author).CanSubmit != want {
			t.Errorf("report submission expected=%v, got %v", want, response.Msg.Tasks)
		}
	}
	if _, err := submit(author, task.Version, report); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("early upload: %v", err)
	}
	assign(approver, 1)
	checkReviews(approver, 1)
	checkReviews(outsider, 0)
	checkReviews(dispatcher, 0)
	checkReport(false)
	approved, err := tasks.ExecuteWorkflowAction(ctx, approver, task.UUID, "approve", "", 2)
	must(err)
	checkReviews(approver, 0)
	checkReport(true)
	if approved.CompletedAt != nil || approved.StatusID != waiting.ID || !get(author).CanSubmit {
		t.Fatal("approval must leave the original task open for the report")
	}
	assign(reviewer, approved.Version)
	checkReviews(reviewer, 0)
	checkReport(true)
	other, err := tasks.Create(ctx, service.TaskRegistration{ServiceID: serviceID, FormVersion: config.Form.Version, Title: "Другая командировка", IdempotencyKey: uuid.NewString()}, author, "")
	must(err)
	list := connect.NewRequest(&api.ListMyTasksRequest{Completed: new(bool), PageSize: 1})
	authorize(list.Header(), author)
	page, err := controller.ListMyTasks(ctx, list)
	must(err)
	if len(page.Msg.Tasks) != 1 || page.Msg.Tasks[0].Uuid != task.UUID || page.Msg.NextCursor == nil {
		t.Fatal("a pending report must precede newer tasks without an action")
	}
	list.Msg.After = page.Msg.NextCursor
	page, err = controller.ListMyTasks(ctx, list)
	must(err)
	if len(page.Msg.Tasks) != 1 || page.Msg.Tasks[0].Uuid != other.UUID || page.Msg.NextCursor != nil {
		t.Fatal("report attention cursor lost the next task")
	}
	version := approved.Version + 1
	if _, err := tasks.ExecuteWorkflowAction(ctx, reviewer, task.UUID, "accept", "", version); !errors.Is(err, storage.ErrTaskReportRequired) {
		t.Fatalf("accept without report: %v", err)
	}
	if _, err := submit(author, version, nil); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("missing report with supporting files: %v", err)
	}
	if _, err := submit(outsider, version, report); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("outsider upload: %v", err)
	}
	first, err := submit(author, version, report)
	must(err)
	checkReport(false)
	checkReviews(reviewer, 1)
	reports := get(reviewer).Reports
	if len(reports) != 1 || reports[0].AuthorName == "" || reports[0].CreatedAt == nil || len(reports[0].Files) != 2 || !reports[0].Files[0].MainReport {
		t.Fatalf("unexpected report metadata: %v", reports)
	}
	for _, actor := range []string{author, reviewer, outsider, approver} {
		req := connect.NewRequest(&api.DownloadTaskReportFileRequest{Uuid: task.UUID, FileId: reports[0].Files[1].Id})
		authorize(req.Header(), actor)
		response, err := controller.DownloadTaskReportFile(ctx, req)
		if actor == author || actor == reviewer {
			must(err)
			if string(response.Msg.Content) != string(proof.Content) {
				t.Fatal("wrong file contents")
			}
		} else if connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("foreign download: %v", err)
		}
	}
	if _, err := tasks.ExecuteWorkflowAction(ctx, reviewer, task.UUID, "return", "", first.Msg.Version); !errors.Is(err, storage.ErrTaskWorkflowComment) {
		t.Fatalf("return without reason: %v", err)
	}
	const reason = "Добавьте билеты"
	returned, err := tasks.ExecuteWorkflowAction(ctx, reviewer, task.UUID, "return", reason, first.Msg.Version)
	must(err)
	checkReport(true)
	checkReviews(reviewer, 0)
	state := get(author)
	if !state.CanSubmit || state.Reports[0].ReturnReason != reason || returned.CompletedAt != nil {
		t.Fatal("return must open resubmission with the reason")
	}
	if _, err := tasks.ExecuteWorkflowAction(ctx, reviewer, task.UUID, "accept", "", returned.Version); !errors.Is(err, storage.ErrTaskReportRequired) {
		t.Fatalf("accept returned report: %v", err)
	}
	second, err := submit(author, returned.Version, &api.TaskReportUpload{Name: "report-v2.pdf", Content: report.Content})
	must(err)
	checkReport(false)
	checkReviews(reviewer, 1)
	_, err = tasks.ExecuteWorkflowAction(ctx, reviewer, task.UUID, "accept", "", second.Msg.Version)
	must(err)
	checkReviews(reviewer, 0)
	details, err := store.GetMine(ctx, author, task.UUID)
	must(err)
	state = get(author)
	checkWorkflowAlerts(t, db, task.UUID)
	if details.Number != task.Number || details.CompletedAt == nil || state.CanSubmit ||
		len(state.Reports) != 2 || !state.Reports[0].Accepted || state.Reports[1].ReturnReason != reason {
		t.Fatal("report process must finish under the original number with both submissions")
	}
}
