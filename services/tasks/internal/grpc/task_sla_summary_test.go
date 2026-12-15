package grpc

import (
	"testing"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	"github.com/google/uuid"
)

func TestReportAssigneesIncludeActivityOnOlderTasks(t *testing.T) {
	db := taskAccessDB(t)
	store := storage.NewTaskStorage(db)
	viewer, executor := uuid.NewString(), uuid.NewString()
	queue := "report"
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	before := from.AddDate(0, 1, 0)
	filter := models.TaskSLASummaryFilter{CreatedFrom: &from, CreatedBefore: &before}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(db.Create(&models.Queue{Code: queue, Name: "Report"}).Error)
	must(db.Create(&models.QueueViewAccess{QueueCode: queue, UserUUID: viewer}).Error)
	for _, eventTime := range []time.Time{from, before} {
		assignee := executor
		if eventTime == before {
			assignee = uuid.NewString()
		}
		task := models.Task{Title: queue, Number: uuid.NewString(), AuthorID: uuid.NewString(), QueueID: &queue, AssigneeUUID: &assignee, RoutingOutcome: models.RouteMatched, CreatedAt: from.Add(-time.Hour)}
		must(db.Create(&task).Error)
		must(db.Create(&models.TaskEvent{TaskID: task.ID, Kind: "completed", CreatedAt: eventTime}).Error)
	}
	ids, err := store.ListReportAssigneeIDs(t.Context(), viewer, "", filter)
	must(err)
	if len(ids) != 1 || ids[0] != executor {
		t.Fatalf("report assignees: %v", ids)
	}
	ids, err = store.ListReportAssigneeIDs(t.Context(), viewer, queue, filter)
	must(err)
	if len(ids) != 0 {
		t.Fatalf("queue assignees: %v", ids)
	}
}
