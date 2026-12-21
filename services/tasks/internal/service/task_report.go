package service

import (
	"context"
	"fmt"
	"math"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
)

var reportFileTypes = []string{
	"application/pdf", "image/jpeg", "image/png",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}

func (s *TaskService) SubmitTaskReport(ctx context.Context, actor, name, uuid string, version int64, files []models.TaskReportFile) (int64, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return 0, err
	}
	if version <= 0 || version == math.MaxInt64 {
		return 0, fmt.Errorf("%w: недопустимая версия заявки", ErrInvalidTask)
	}
	if len(files) == 0 || len(files[0].Content) == 0 || len(files) > 6 {
		return 0, fmt.Errorf("%w: приложите отчёт и до пяти подтверждающих файлов", ErrInvalidTask)
	}
	total := 0
	for i := range files {
		file := &files[i]
		total += len(file.Content)
		if len(file.Content) == 0 || total > maxTaskAttachmentBytes || !validAttachmentName(file.Name) {
			return 0, fmt.Errorf("%w: укажите имена файлов и соблюдайте общий лимит 5 МБ", ErrInvalidTask)
		}
		if !matchesAttachmentType(file.Name, file.Content, reportFileTypes) {
			return 0, fmt.Errorf("%w: допустимы файлы PDF, DOCX, XLSX, JPEG и PNG", ErrInvalidTask)
		}
		file.MainReport = i == 0
	}
	if name == "" {
		name = actor
	}
	return s.storage.SubmitTaskReport(ctx, id, actor, name, version, files)
}

func (s *TaskService) GetTaskReports(ctx context.Context, actor, uuid string) (storage.TaskReports, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return storage.TaskReports{}, err
	}
	return s.storage.GetTaskReports(ctx, id, actor)
}

func (s *TaskService) DownloadTaskReportFile(ctx context.Context, actor, uuid string, fileID int64) (models.TaskReportFile, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return models.TaskReportFile{}, err
	}
	if fileID <= 0 {
		return models.TaskReportFile{}, fmt.Errorf("%w: недопустимый идентификатор файла", ErrInvalidTask)
	}
	return s.storage.DownloadTaskReportFile(ctx, id, actor, fileID)
}
