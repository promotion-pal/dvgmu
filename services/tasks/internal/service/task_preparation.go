package service

import (
	"context"
	"slices"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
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
		if (in.SaveDraft || in.Preview || in.TemplateVersion != 0) && version != in.TemplateVersion {
			return storage.ErrTaskVersionConflict
		}
		out.Title, out.TemplateVersion = draft.Title, version
		if in.MetadataOnly {
			return nil
		}
		saved, err := loadPreparation(tx, task.ID, actor, version)
		if err != nil {
			return err
		}
		out.Revision = saved.Revision
		write := in.Preview || in.SaveDraft
		manual := in.Manual
		if write {
			if saved.Revision != in.Revision {
				return storage.ErrTaskVersionConflict
			}
			if manual == nil {
				manual = &structpb.Struct{}
			}
		} else {
			manual = &structpb.Struct{}
			if err := proto.Unmarshal(saved.Manual, manual); err != nil {
				return err
			}
		}
		if text := strings.TrimSpace(in.Result); text != "" {
			task.Result = &text
		}
		values, err := renderer.values(ctx, templates, task, draft.Fields)
		if err != nil {
			return err
		}
		if err := applyExecutorValues(draft.Fields, values, manual); err != nil {
			return err
		}
		out.Document, err = fillDocument(ctx, draft, values, !in.Preview)
		if err != nil {
			return err
		}
		if write {
			raw, err := proto.Marshal(manual)
			if err != nil {
				return err
			}
			var resolved []byte
			if in.Preview {
				resolved, err = proto.Marshal(out.Document.Resolved)
				if err != nil {
					return err
				}
			}
			out.Revision++
			if err := tx.Exec(`INSERT INTO task_document_drafts(task_id,actor,template_version,task_version,revision,manual,resolved,content)
 VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(task_id,actor,template_version) DO UPDATE SET
 task_version=excluded.task_version,revision=excluded.revision,manual=excluded.manual,resolved=excluded.resolved,content=excluded.content`,
				task.ID, actor, version, task.Version, out.Revision, raw, resolved, out.Document.Content).Error; err != nil {
				return err
			}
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

func applyExecutorValues(fields []*api.DocumentField, values, manual *structpb.Struct) error {
	if proto.Size(manual) > 256*1024 {
		return invalidDocument("слишком большой объём данных исполнителя")
	}
	allowed := make(map[string]bool)
	for _, f := range fields {
		if f.ExecutorInput && !automatic(f) {
			allowed[f.Name] = true
		}
	}
	for key, value := range manual.GetFields() {
		if !allowed[key] {
			return invalidDocument("можно изменить только поля исполнителя")
		}
		values.Fields[key] = value
	}
	return nil
}

type preparation struct {
	Revision, TaskVersion     int64
	Manual, Resolved, Content []byte
}

func loadPreparation(tx *gorm.DB, id int64, actor string, version int64) (preparation, error) {
	var row preparation
	err := tx.Raw("SELECT revision, task_version, manual, resolved, content FROM task_document_drafts WHERE task_id=? AND actor=? AND template_version=?", id, actor, version).Scan(&row).Error
	return row, err
}
