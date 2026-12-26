package service

import (
	"context"
	"slices"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

func (s *TaskService) PrepareDocument(ctx context.Context, actor string, in *api.PrepareTaskDocumentRequest, renderer TaskPDFRenderer) (*api.PrepareTaskDocumentResponse, error) {
	uuid, err := validateTaskLookup(actor, in.Uuid)
	if err != nil {
		return nil, err
	}
	if in.ExpectedVersion <= 0 || utf8.RuneCountInString(in.Result) > 4000 || strings.ContainsRune(in.Result, 0) {
		return nil, ErrInvalidTask
	}
	out := &api.PrepareTaskDocumentResponse{}
	err = s.storage.WithDocumentTask(ctx, uuid, actor, in.ExpectedVersion, func(tx *gorm.DB, task models.Task) error {
		if task.ServiceID == nil {
			return gorm.ErrRecordNotFound
		}
		templates := DocumentTemplates{storage.DocumentTemplates{DB: tx}}
		version, err := templates.PublishedVersionForService(ctx, *task.ServiceID)
		if err != nil {
			return err
		}
		draft, err := templates.PublishedSnapshot(ctx, version)
		if err != nil {
			return err
		}
		if !slices.Contains(draft.PreparationServiceIds, *task.ServiceID) || !slices.Contains(draft.AutoPdfServiceIds, *task.ServiceID) {
			return gorm.ErrRecordNotFound
		}
		if (in.Preview || in.TemplateVersion != 0) && version != in.TemplateVersion {
			return storage.ErrTaskVersionConflict
		}
		out.Title, out.TemplateVersion = draft.Title, version
		if in.MetadataOnly {
			return nil
		}
		if text := strings.TrimSpace(in.Result); text != "" {
			task.Result = &text
		}
		values, err := renderer.values(ctx, templates, task, draft.Fields)
		if err != nil {
			return err
		}
		out.Document, err = fillDocument(ctx, draft, values, !in.Preview)
		if err != nil {
			return err
		}
		// Keep template markup, examples and other services' bindings private.
		for _, field := range draft.Fields {
			field.Example = nil
			field.ServiceValues = nil
			field.TaskFields = nil
			field.DefaultValue = nil
			out.Fields = append(out.Fields, field)
		}
		return nil
	})
	return out, err
}
