package service

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	mdm "fesmu/contract/mdm/entity"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
)

var ErrTaskPDF = errors.New("не удалось сформировать PDF заявки")

type TaskPDFRenderer struct {
	Profiles interface {
		DocumentProfile(context.Context, string, bool) (*mdm.UserFull, error)
		DocumentEmployee(context.Context, string) (map[string]string, error)
	}
}

func taskSourceAvailable(f *api.DocumentField) bool {
	key := f.SourceKey
	if key == "order.date" || key == "order.task_number" || f.MdmKey != "" {
		return true
	}
	return key != "" && !strings.HasPrefix(key, "registry.") && !strings.HasPrefix(key, "order.") && key != "employee.department"
}

func (s DocumentTemplates) validateTaskPDF(ctx context.Context, draft *api.DocumentDraft, services []int64) error {
	enabled := make(map[int64]bool)
	for _, id := range draft.AutoPdfServiceIds {
		if !slices.Contains(services, id) || enabled[id] {
			return invalidDocument("для выдачи PDF выберите услугу в списке привязанных услуг без повторов")
		}
		enabled[id] = true
	}
	schemas := make(map[int64]*entity.ServiceFormSchema)
	openSchemas := make(map[int64][]*entity.ServiceFormSchema)
	for _, id := range draft.PreparationServiceIds {
		if !enabled[id] {
			return invalidDocument("подготовка документа требует выдачи PDF по этой услуге")
		}
	}
	for _, f := range draft.Fields {
		if f.ExecutorInput {
			if automatic(f) {
				return invalidField(f, "у поля исполнителя не может быть автоматического источника")
			}
			for id := range enabled {
				if !slices.Contains(draft.PreparationServiceIds, id) {
					return invalidField(f, "включите подготовку документа для каждой услуги с выдачей PDF")
				}
			}
			continue
		}
		if len(enabled) > 0 && f.Required && !taskSourceAvailable(f) && emptyDocumentValue(f, f.DefaultValue) {
			return invalidField(f, "для автоматической выдачи PDF выберите доступный источник данных заявки или задайте значение по умолчанию")
		}
		if f.SourceKey != "task.field" {
			if len(f.TaskFields) > 0 {
				return invalidField(f, "привязка к форме требует источника «Поле заявки»")
			}
			continue
		}
		for id := range enabled {
			if f.TaskFields[strconv.FormatInt(id, 10)] == "" {
				return invalidField(f, "выберите поле заявки для каждой услуги с выдачей PDF")
			}
		}
		if len(services) > 0 && len(f.TaskFields) == 0 {
			return invalidField(f, "выберите поле заявки")
		}
		for key, code := range f.TaskFields {
			id, err := strconv.ParseInt(key, 10, 64)
			if err != nil || strconv.FormatInt(id, 10) != key || !slices.Contains(services, id) {
				return invalidField(f, "проверьте привязку к услуге")
			}
			if schemas[id] == nil {
				schema, err := s.TaskForm(ctx, id, nil)
				if err != nil {
					return err
				}
				schemas[id] = schema
			}
			field, err := validateTaskFieldBinding(f, code, schemas[id], enabled[id])
			if err != nil {
				return err
			}
			if !enabled[id] || field == nil || !needsRequiredTaskAnswer(f) {
				continue
			}
			if _, ok := openSchemas[id]; !ok {
				openSchemas[id], err = s.OpenTaskForms(ctx, id)
				if err != nil {
					return err
				}
			}
			for _, schema := range openSchemas[id] {
				if _, err := validateTaskFieldBinding(f, code, schema, true); err != nil {
					return invalidField(f, "задайте значение по умолчанию для заявок со старой версией формы")
				}
			}
		}
	}
	return nil
}

func (r TaskPDFRenderer) Render(ctx context.Context, tx *gorm.DB, task models.Task) (int64, []byte, error) {
	if task.ServiceID == nil {
		return 0, nil, nil
	}
	s := DocumentTemplates{storage.DocumentTemplates{DB: tx}}
	version, err := s.PublishedVersionForService(ctx, *task.ServiceID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, nil, nil
	}
	if err != nil {
		return 0, nil, err
	}
	draft, err := s.PublishedSnapshot(ctx, version)
	if err != nil {
		return 0, nil, err
	}
	if !slices.Contains(draft.AutoPdfServiceIds, *task.ServiceID) {
		return 0, nil, nil
	}
	values, err := r.values(ctx, s, task, draft.Fields)
	if err == nil && slices.Contains(draft.PreparationServiceIds, *task.ServiceID) {
		stale := fmt.Errorf("%w: откройте предпросмотр PDF для текущей версии заявки перед завершением", ErrTaskPDF)
		if task.AssigneeUUID == nil {
			return 0, nil, stale
		}
		row, e := loadPreparation(tx, task.ID, *task.AssigneeUUID, version)
		if e != nil {
			return 0, nil, e
		}
		manual, previous := &structpb.Struct{}, &structpb.Struct{}
		if row.TaskVersion+1 != task.Version || len(row.Content) == 0 || proto.Unmarshal(row.Manual, manual) != nil || proto.Unmarshal(row.Resolved, previous) != nil || applyExecutorValues(draft.Fields, values, manual) != nil {
			return 0, nil, stale
		}
		current, e := fillDocument(ctx, draft, values, true)
		if e != nil || !proto.Equal(previous, current.Resolved) {
			return 0, nil, stale
		}
		if e := tx.Exec("DELETE FROM task_document_drafts WHERE task_id=?", task.ID).Error; e != nil {
			return 0, nil, e
		}
		return version, row.Content, nil
	}
	if err == nil {
		var result *api.DocumentResult
		result, err = fillDocument(ctx, draft, values, false)
		if err == nil {
			return version, result.Content, nil
		}
	}
	if connect.CodeOf(err) == connect.CodeInvalidArgument {
		var invalid *connect.Error
		if errors.As(err, &invalid) {
			return 0, nil, fmt.Errorf("%w: %s", ErrTaskPDF, invalid.Message())
		}
	}
	if ctx.Err() != nil {
		return 0, nil, ctx.Err()
	}
	return 0, nil, fmt.Errorf("%w: проверьте настройки шаблона и повторите попытку", ErrTaskPDF)
}

func needsStudyData(f *api.DocumentField) bool {
	switch f.MdmKey {
	case "", "first_name", "last_name", "patronymic", "birthday":
		return false
	}
	return true
}

func (r TaskPDFRenderer) values(ctx context.Context, s DocumentTemplates, task models.Task, fields []*api.DocumentField) (*structpb.Struct, error) {
	id := *task.ServiceID
	var profile *mdm.UserFull
	var err error
	if slices.ContainsFunc(fields, func(f *api.DocumentField) bool {
		return f.MdmKey != "" || (strings.HasPrefix(f.SourceKey, "computed.") && f.SourceKey != "computed.employee_initials")
	}) {
		profile, err = r.Profiles.DocumentProfile(ctx, task.AuthorID, slices.ContainsFunc(fields, needsStudyData))
		if err != nil {
			return nil, err
		}
	}
	zone, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		return nil, err
	}
	attrs := map[string]string{"order.task_number": task.Number, "order.date": task.CreatedAt.In(zone).Format("02.01.2006")}
	if task.AssigneeUUID != nil && slices.ContainsFunc(fields, func(f *api.DocumentField) bool {
		return strings.HasPrefix(f.SourceKey, "employee.") || f.SourceKey == "computed.employee_initials"
	}) {
		employee, err := r.Profiles.DocumentEmployee(ctx, *task.AssigneeUUID)
		if err != nil {
			return nil, err
		}
		maps.Copy(attrs, employee)
	}
	values, err := s.studyValues(ctx, id, fields, profile, nil, attrs)
	if err != nil {
		return nil, err
	}
	var schema *entity.ServiceFormSchema
	if task.FormVersion != nil && *task.FormVersion > 0 && slices.ContainsFunc(fields, func(f *api.DocumentField) bool { return f.SourceKey == "task.field" }) {
		schema, err = s.TaskForm(ctx, id, task.FormVersion)
		if err != nil {
			return nil, err
		}
	}
	resolve := taskFieldResolver(task, schema)
	for _, f := range fields {
		if f.SourceKey != "task.field" {
			continue
		}
		value, err := resolve(f, f.TaskFields[strconv.FormatInt(id, 10)])
		if err != nil {
			return nil, err
		}
		if emptyDocumentValue(f, value) {
			continue
		}
		if _, err := formatDocumentValue(f, value); err != nil {
			if needsRequiredTaskAnswer(f) {
				return nil, err
			}
			continue
		}
		values.Fields[f.Name] = value
	}
	return values, nil
}
