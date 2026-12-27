package service

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"dvgmu/tasks/internal/domain/models"
	mdm "fesmu/contract/mdm/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/structpb"
)

func automatic(field *api.DocumentField) bool {
	return field.GetMdmKey() != "" || field.GetSourceKey() != ""
}

func (s DocumentTemplates) PrintFields(ctx context.Context, entry models.Service) (*api.DocumentPrintFields, error) {
	fields, err := s.PublishedFields(ctx, entry.PublishedVersionID)
	if err != nil {
		return nil, err
	}
	form := &api.DocumentPrintFields{
		VersionId:   entry.PublishedVersionID,
		ServiceName: entry.Name, Paper: entry.Paper, Electronic: entry.Electronic,
	}
	for _, field := range fields {
		if field.SourceKey == "registry.number" && field.MaxLength > 0 &&
			(form.RegistryNumberMaxLength == 0 || field.MaxLength < form.RegistryNumberMaxLength) {
			form.RegistryNumberMaxLength = field.MaxLength
		}
	}
	form.Fields = slices.DeleteFunc(fields, automatic)
	return form, nil
}

func (s DocumentTemplates) validateSources(ctx context.Context, fields []*api.DocumentField, serviceIDs []int64) error {
	catalog := make(map[string]*api.DocumentMdmSource)
	if slices.ContainsFunc(fields, automatic) {
		sources, err := s.Sources(ctx)
		if err != nil {
			return err
		}
		for _, src := range sources {
			catalog[src.Key] = src
		}
	}
	for _, f := range fields {
		if f.SourceKey != "service.value" && len(f.ServiceValues) > 0 {
			return invalidField(f, "значения по услугам требуют соответствующего источника")
		}
		if !automatic(f) {
			continue
		}
		key := f.SourceKey
		if f.MdmKey != "" {
			if key != "" {
				return invalidField(f, "выберите только один источник")
			}
			key = f.MdmKey
		}
		src := catalog[key]
		if src == nil || (src.Category == "МДМ") != (f.MdmKey != "") {
			return invalidField(f, "источник данных не найден")
		}
		text := f.Type == "multiline" || (f.Type == "text" && src.Type != "multiline")
		if src.Type != "any" && src.Type != f.Type && !text {
			return invalidField(f, "источник несовместим с типом поля")
		}
		if key == "service.value" {
			for id, v := range f.ServiceValues {
				n, err := strconv.ParseInt(id, 10, 64)
				if err != nil || n <= 0 || strconv.FormatInt(n, 10) != id {
					return invalidField(f, "некорректный идентификатор услуги")
				}
				if _, err := formatDocumentValue(f, v); err != nil {
					return err
				}
			}
			if f.Required && emptyDocumentValue(f, f.DefaultValue) {
				for _, id := range serviceIDs {
					if emptyDocumentValue(f, f.ServiceValues[strconv.FormatInt(id, 10)]) {
						return invalidField(f, "заполните значение для каждой выбранной услуги или задайте значение по умолчанию")
					}
				}
			}
		}
	}
	return nil
}

func (s DocumentTemplates) studyValues(ctx context.Context, serviceID int64, fields []*api.DocumentField, profile *mdm.UserFull, manual *structpb.Struct, attributes map[string]string) (*structpb.Struct, error) {
	if err := s.validateSources(ctx, fields, []int64{serviceID}); err != nil {
		return nil, err
	}
	zone, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		return nil, err
	}
	source := contextValues(time.Now().In(zone), profile, attributes)
	if slices.ContainsFunc(fields, func(f *api.DocumentField) bool {
		return strings.HasPrefix(f.SourceKey, "service.") && f.SourceKey != "service.value"
	}) {
		serviceValues, err := s.ServiceValues(ctx, serviceID)
		if err != nil {
			return nil, err
		}
		maps.Copy(source, serviceValues)
	}
	if profile.GetStudent() == nil {
		user := profile.GetUser()
		source["last_name"], source["first_name"], source["patronymic"] = user.GetLastName(), user.GetFirstName(), user.GetPatronymic()
		if dob := user.GetBirthday(); dob != nil && dob.IsValid() {
			source["birthday"] = dob.AsTime().Format("02.01.2006")
		}
	} else if slices.ContainsFunc(fields, func(f *api.DocumentField) bool {
		return f.MdmKey != "" && !strings.HasPrefix(f.MdmKey, "student.")
	}) {
		derived, err := studyCertificateValues(ctx, profile)
		if err != nil {
			return nil, err
		}
		maps.Copy(source, derived)
	}
	profile.GetStudent().ProtoReflect().Range(func(f protoreflect.FieldDescriptor, value protoreflect.Value) bool {
		if !f.IsList() && f.Message() == nil {
			source["student."+string(f.Name())] = value.String()
		}
		return true
	})
	return printValues(fields, source, manual, serviceID)
}

func shortName(last, first, middle string) string {
	name := strings.TrimSpace(last)
	for _, part := range []string{first, middle} {
		if part = strings.TrimSpace(part); part != "" {
			initial, _ := utf8.DecodeRuneInString(part)
			name += " " + strings.ToUpper(string(initial)) + "."
		}
	}
	return strings.TrimSpace(name)
}

func contextValues(now time.Time, profile *mdm.UserFull, attributes map[string]string) map[string]string {
	values := map[string]string{}
	for key, v := range attributes {
		if strings.HasPrefix(key, "order.") || strings.HasPrefix(key, "employee.") || strings.HasPrefix(key, "registry.") {
			values[key] = v
		}
	}
	start := now.Year()
	if now.Month() < time.September {
		start--
	}
	values["system.date"] = now.Format("02.01.2006")
	values["system.time"] = now.Format("15:04")
	values["system.year"] = strconv.Itoa(now.Year())
	values["system.academic_year"] = fmt.Sprintf("%d/%d", start, start+1)
	user := profile.GetUser()
	values["computed.full_name"] = strings.Join(strings.Fields(user.GetLastName()+" "+user.GetFirstName()+" "+user.GetPatronymic()), " ")
	values["computed.student_initials"] = shortName(user.GetLastName(), user.GetFirstName(), user.GetPatronymic())
	values["computed.employee_initials"] = shortName(values["employee.last_name"], values["employee.first_name"], values["employee.patronymic"])
	if dob := user.GetBirthday(); dob != nil && dob.IsValid() {
		born := dob.AsTime()
		age := now.Year() - born.Year()
		if now.Month() < born.Month() || (now.Month() == born.Month() && now.Day() < born.Day()) {
			age--
		}
		if age >= 0 {
			values["computed.age"] = strconv.Itoa(age)
		}
	}
	return values
}

func printValues(fields []*api.DocumentField, source map[string]string, manual *structpb.Struct, serviceID int64) (*structpb.Struct, error) {
	values := &structpb.Struct{Fields: make(map[string]*structpb.Value)}
	maps.Copy(values.Fields, manual.GetFields())
	for _, f := range fields {
		if !automatic(f) {
			continue
		}
		if _, ok := values.Fields[f.Name]; ok {
			return nil, invalidField(f, "автоматическое значение нельзя изменить вручную")
		}
		if f.SourceKey == "service.value" {
			if value := f.ServiceValues[strconv.FormatInt(serviceID, 10)]; !emptyDocumentValue(f, value) {
				values.Fields[f.Name] = value
			}
			continue
		}
		key := f.SourceKey
		if f.MdmKey != "" {
			key = f.MdmKey
		}
		raw := strings.TrimSpace(source[key])
		if raw == "" {
			continue
		}
		switch f.Type {
		case "number":
			n, err := strconv.ParseFloat(raw, 64)
			if err != nil {
				return nil, invalidField(f, "источник не вернул число")
			}
			values.Fields[f.Name] = structpb.NewNumberValue(n)
		case "date":
			date, err := time.Parse("02.01.2006", raw)
			if err != nil {
				return nil, invalidField(f, "источник не вернул дату")
			}
			values.Fields[f.Name] = structpb.NewStringValue(date.Format(time.DateOnly))
		default:
			values.Fields[f.Name] = structpb.NewStringValue(raw)
		}
	}
	return values, nil
}
