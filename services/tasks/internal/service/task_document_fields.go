package service

import (
	"strings"
	"time"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/structpb"
)

func validateTaskFieldBinding(f *api.DocumentField, code string, schema *entity.ServiceFormSchema, automatic bool) (*entity.FormField, error) {
	field, kind, err := taskFieldSource(f, code, schema)
	if err != nil {
		return nil, err
	}
	if kind == "attachment" {
		return nil, invalidField(f, "нельзя подставить вложение в документ")
	}
	if kind == "" {
		return nil, invalidField(f, "поле не найдено в форме заявки")
	}
	if !compatibleTaskFieldType(f, kind) {
		return nil, invalidField(f, "тип поля несовместим с данными заявки")
	}
	if automatic && needsRequiredTaskAnswer(f) && (code == "@description" || (field != nil && !field.GetRequired())) {
		return nil, invalidField(f, "выберите обязательное поле заявки или задайте значение по умолчанию")
	}
	if automatic && needsRequiredTaskAnswer(f) && !taskAnswerFits(f, code, field) {
		return nil, invalidField(f, "расширьте ограничения поля до допустимых в заявке или задайте значение по умолчанию")
	}
	return field, nil
}

func taskAnswerFits(f *api.DocumentField, code string, field *entity.FormField) bool {
	if f.Type == "number" {
		bounds := field.GetNumber()
		return (f.Min == nil || bounds != nil && bounds.Min != nil && *bounds.Min >= *f.Min) &&
			(f.Max == nil || bounds != nil && bounds.Max != nil && *bounds.Max <= *f.Max)
	}
	if f.MaxLength == 0 {
		return true
	}
	var limit int
	switch code {
	case "@title":
		limit = 150
	case "@number":
		limit = 28
	case "@result":
		limit = 4000
	case "@date":
		limit = 10
	default:
		switch field.GetType() {
		case entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT, entity.FormFieldType_FORM_FIELD_TYPE_LONG_TEXT:
			limit = int(field.GetText().GetMaxLength())
		case entity.FormFieldType_FORM_FIELD_TYPE_DATE:
			limit = 10
		case entity.FormFieldType_FORM_FIELD_TYPE_TIME:
			limit = 5
		case entity.FormFieldType_FORM_FIELD_TYPE_BOOLEAN:
			limit = 3
		case entity.FormFieldType_FORM_FIELD_TYPE_NUMBER:
			limit = 327
		case entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE, entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE:
			for i, option := range field.GetChoice().GetOptions() {
				size := utf8.RuneCountInString(option.Name)
				if field.Type == entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE {
					limit = max(limit, size)
				} else {
					if i > 0 {
						limit += 2
					}
					limit += size
				}
			}
		}
	}
	return limit > 0 && limit <= int(f.MaxLength)
}

func compatibleTaskFieldType(f *api.DocumentField, kind string) bool {
	return f.Type == "text" || f.Type == "multiline" ||
		f.Type == kind && (kind == "date" || kind == "number" || kind == "boolean")
}

func needsRequiredTaskAnswer(f *api.DocumentField) bool {
	return f.Required && emptyDocumentValue(f, f.DefaultValue)
}

func taskFieldSource(f *api.DocumentField, code string, schema *entity.ServiceFormSchema) (*entity.FormField, string, error) {
	var field *entity.FormField
	kind := "multiline"
	switch code {
	case "@title", "@number", "@description", "@result":
	case "@date":
		kind = "date"
	default:
		if !catalogCodePattern.MatchString(code) {
			return nil, "", invalidField(f, "поле не найдено в форме заявки")
		}
		for _, item := range schema.GetFields() {
			if item.GetCode() == code {
				field = item
				break
			}
		}
		if field == nil {
			return nil, "", nil
		}
		switch field.Type {
		case entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT, entity.FormFieldType_FORM_FIELD_TYPE_LONG_TEXT, entity.FormFieldType_FORM_FIELD_TYPE_TIME, entity.FormFieldType_FORM_FIELD_TYPE_ROOM:
		case entity.FormFieldType_FORM_FIELD_TYPE_NUMBER:
			kind = "number"
		case entity.FormFieldType_FORM_FIELD_TYPE_DATE:
			kind = "date"
		case entity.FormFieldType_FORM_FIELD_TYPE_BOOLEAN:
			kind = "boolean"
		case entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE:
			kind = "choice"
		case entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE:
			kind = "multi"
		case entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT:
			kind = "attachment"
		default:
			return nil, "", invalidField(f, "неподдерживаемый тип поля заявки")
		}
	}
	return field, kind, nil
}

func taskFieldResolver(task models.Task, schema *entity.ServiceFormSchema) func(*api.DocumentField, string) (*structpb.Value, error) {
	var extra *structpb.Struct
	return func(f *api.DocumentField, code string) (*structpb.Value, error) {
		field, kind, err := taskFieldSource(f, code, schema)
		if err != nil || kind == "" {
			return nil, err
		}
		if kind != "attachment" && !compatibleTaskFieldType(f, kind) {
			if field != nil && !needsRequiredTaskAnswer(f) {
				return nil, nil
			}
			return nil, invalidField(f, "тип поля несовместим с данными заявки")
		}
		var value *structpb.Value
		switch code {
		case "@title":
			value = structpb.NewStringValue(task.Title)
		case "@number":
			value = structpb.NewStringValue(task.Number)
		case "@result":
			if task.Result != nil {
				value = structpb.NewStringValue(*task.Result)
			}
		case "@description":
			value = structpb.NewStringValue(task.Description)
		case "@date":
			if task.CreatedAt.IsZero() {
				return nil, nil
			}
			zone, err := time.LoadLocation("Asia/Vladivostok")
			if err != nil {
				return nil, invalidField(f, "не удалось определить часовой пояс заявки")
			}
			value = structpb.NewStringValue(task.CreatedAt.In(zone).Format(time.DateOnly))
		default:
			if field.GetType() == entity.FormFieldType_FORM_FIELD_TYPE_ROOM {
				value = structpb.NewStringValue(task.RoomName)
				break
			}
			if extra == nil {
				var answers structpb.Struct
				if task.ExtraFields != "" && protojson.Unmarshal([]byte(task.ExtraFields), &answers) != nil {
					return nil, invalidField(f, "не удалось прочитать ответы заявки")
				}
				extra = &answers
			}
			value = extra.Fields[code]
		}
		if kind == "attachment" {
			if !needsRequiredTaskAnswer(f) && (value == nil || value.GetListValue() != nil) {
				return nil, nil
			}
			return nil, invalidField(f, "нельзя подставить вложение в документ")
		}
		source := &api.DocumentField{Name: f.Name, Label: f.Label, Type: kind}
		if emptyDocumentValue(source, value) {
			return nil, nil
		}
		if field != nil && validateTaskField(field, value) != nil {
			return nil, invalidField(f, "ответ не соответствует полю заявки")
		}
		if f.Type != "text" && f.Type != "multiline" {
			return value, nil
		}
		for _, option := range field.GetChoice().GetOptions() {
			source.Options = append(source.Options, &api.DocumentOption{Code: option.GetCode(), Label: option.GetName()})
		}
		render, err := formatDocumentValue(source, value)
		if err != nil {
			return nil, err
		}
		text := render.Value
		if f.Type == "text" && strings.ContainsAny(text, "\r\n") {
			text = strings.Join(strings.Fields(text), " ")
		}
		return structpb.NewStringValue(text), nil
	}
}
