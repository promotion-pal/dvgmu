package service

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
)

func normalizeBasicFields(form *entity.ServiceFormSchema) error {
	b := form.Basic
	if b == nil {
		return nil
	}
	for _, label := range []*string{&b.TitleLabel, &b.TitleHint, &b.DescriptionLabel, &b.DescriptionHint} {
		*label = strings.TrimSpace(*label)
		if strings.ContainsRune(*label, 0) || utf8.RuneCountInString(*label) > 150 {
			return fmt.Errorf("%w: проверьте подписи и подсказки", ErrInvalidServiceForm)
		}
	}
	switch b.TitleMode {
	case entity.TaskTitleMode_TASK_TITLE_MODE_MANUAL, entity.TaskTitleMode_TASK_TITLE_MODE_SERVICE:
		if len(b.TitleParts) != 0 {
			return fmt.Errorf("%w: части темы допустимы только для шаблона", ErrInvalidServiceForm)
		}
	case entity.TaskTitleMode_TASK_TITLE_MODE_TEMPLATE:
		available := make(map[string]bool)
		for _, f := range form.Fields {
			available[f.Code] = f.Type != entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT
		}
		hasField := false
		for _, part := range b.TitleParts {
			if part == nil {
				return ErrInvalidServiceForm
			}
			part.Text = strings.TrimSpace(part.Text)
			if part.FieldCode != "" {
				if part.Text != "" || !available[part.FieldCode] {
					return fmt.Errorf("%w: выберите доступное поле для темы", ErrInvalidServiceForm)
				}
				hasField = true
			} else if !validCatalogName(part.Text) {
				return fmt.Errorf("%w: проверьте текст в теме", ErrInvalidServiceForm)
			}
		}
		if !hasField {
			return fmt.Errorf("%w: добавьте поле формы в тему", ErrInvalidServiceForm)
		}
	default:
		return ErrInvalidServiceForm
	}
	// Do not create a new form version just for opening the editor.
	if proto.Size(b) == 0 {
		form.Basic = nil
	}
	return nil
}

// The title uses the locked service and form snapshot, never a client-rendered template.
func registrationTitle(task models.Task, service models.Service, form *entity.ServiceFormSchema) (string, error) {
	b := form.Basic
	// Storage always applies the private title.
	if service.Confidential {
		return "", nil
	}
	switch b.GetTitleMode() {
	case entity.TaskTitleMode_TASK_TITLE_MODE_MANUAL:
		if !validCatalogName(task.Title) {
			return "", fmt.Errorf("%w: title must contain 1 to 150 characters", ErrInvalidTask)
		}
		return task.Title, nil
	case entity.TaskTitleMode_TASK_TITLE_MODE_SERVICE:
		return service.Name, nil
	case entity.TaskTitleMode_TASK_TITLE_MODE_TEMPLATE:
		resolve := taskFieldResolver(task, form)
		var title strings.Builder
		for _, part := range b.TitleParts {
			text := part.Text
			if part.FieldCode != "" {
				value, err := resolve(&api.DocumentField{Type: "text"}, part.FieldCode)
				if err != nil {
					return "", fmt.Errorf("%w: invalid title field %q", ErrInvalidTask, part.FieldCode)
				}
				text = value.GetStringValue()
			}
			text = strings.Join(strings.Fields(text), " ")
			if text == "" {
				continue
			}
			if title.Len() > 0 {
				title.WriteByte(' ')
			}
			title.WriteString(text)
			if utf8.RuneCountInString(title.String()) > 150 {
				return string([]rune(title.String())[:149]) + "…", nil
			}
		}
		if title.Len() == 0 {
			return service.Name, nil
		}
		return title.String(), nil
	default:
		return "", ErrInvalidTask
	}
}
