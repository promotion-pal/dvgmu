package main

import (
	"fmt"
	"io"
	"os"

	"ariga.io/atlas-provider-gorm/gormschema"
	"dvgmu/tasks/internal/domain/models"
)

func main() {
	statements, err := gormschema.New("postgres").Load(
		&models.Task{}, &models.Direction{}, &models.Service{}, &models.Status{}, &models.Priority{}, &models.Queue{}, &models.ReviewQueueSetting{},
		&models.ServiceFormVersion{}, &models.ServiceSettings{}, &models.ServiceRoom{}, &models.ServiceStartTransition{}, &models.ServiceCompleteTransition{}, &models.ServiceClarificationTransition{}, &models.TaskClarification{}, &models.ServiceResultReviewSettings{}, &models.TaskResultReview{}, &models.ServiceResultDisputeSettings{}, &models.ServiceRoutes{},
		&models.QueueViewAccess{}, &models.QueueAssignAccess{}, &models.DirectionAccess{},
		&models.TaskNumberCounter{}, &models.TaskEvent{}, &models.TaskRegistrationKey{}, &models.ServiceHandoff{}, &models.TaskHandoff{},
		&models.ServiceWorkflow{}, &models.TaskWorkflow{}, &models.TaskReport{}, &models.TaskReportFile{},
	)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load GORM schema: %v\n", err)
		os.Exit(1)
	}
	_, _ = io.WriteString(os.Stdout, statements)
}
