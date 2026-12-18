package service

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	files "fesmu/contract/file/service"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
)

var (
	documentFieldName  = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`)
	documentOptionCode = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

func invalidField(f *api.DocumentField, reason string) error {
	return invalidDocument(fmt.Sprintf("Поле «%s» (%s): %s", f.Label, f.Name, reason))
}

func validateDocumentFields(fields []*api.DocumentField, sources []*api.DocumentSource) error {
	byKey := make(map[string]*api.DocumentSource, len(sources))
	for _, source := range sources {
		byKey[source.GetKey()] = source
	}
	seen := make(map[string]bool, len(fields))
	for _, f := range fields {
		if !documentFieldName.MatchString(f.GetName()) || seen[f.Name] {
			return invalidDocument(fmt.Sprintf("Проверьте имя и уникальность поля %q", f.GetName()))
		}
		seen[f.Name] = true
		if !validCatalogName(f.Label) || strings.TrimSpace(f.Label) == "" || utf8.RuneCountInString(f.Hint) > 500 || strings.ContainsRune(f.Hint, 0) {
			return invalidDocument(fmt.Sprintf("Проверьте название и подсказку поля %q", f.Name))
		}
		var source *api.DocumentSource
		if f.Source != "manual" && f.Source != "constant" {
			source = byKey[f.Source]
			if source == nil || source.Type != f.Type {
				return invalidField(f, "источник недоступен или имеет другой тип")
			}
			if f.DefaultValue != nil {
				return invalidField(f, "для автоматического источника нельзя задавать значение по умолчанию")
			}
		}
		if f.Fallback && !source.GetAllowFallback() {
			return invalidField(f, "резервный ввод недоступен для этого источника")
		}
		if err := validateDocumentFieldSettings(f, source); err != nil {
			return err
		}
		if f.Source == "constant" && emptyDocumentValue(f, f.DefaultValue) {
			return invalidField(f, "задайте постоянное значение")
		}
		for _, value := range []*structpb.Value{f.DefaultValue, f.Example} {
			if _, err := formatDocumentValue(f, value); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateDocumentFieldSettings(f *api.DocumentField, source *api.DocumentSource) error {
	choice := f.Type == "choice" || f.Type == "multi"
	text := f.Type == "text" || f.Type == "multiline"
	if !text && !choice && f.Type != "boolean" && f.Type != "date" && f.Type != "number" {
		return invalidField(f, "неизвестный тип")
	}
	if f.MaxLength < 0 || f.MaxLength > 32768 || (!text && f.MaxLength != 0) {
		return invalidField(f, "проверьте ограничение длины текста")
	}
	for _, bound := range []*float64{f.Min, f.Max} {
		if bound != nil && (f.Type != "number" || math.IsNaN(*bound) || math.IsInf(*bound, 0)) {
			return invalidField(f, "некорректная граница числового значения")
		}
	}
	if f.Min != nil && f.Max != nil && *f.Min > *f.Max {
		return invalidField(f, "минимум больше максимума")
	}
	if f.Display != "" && f.Display != "text" && !(f.Display == "underline" && (choice || f.Type == "boolean")) {
		return invalidField(f, "недопустимый способ отображения")
	}
	if !choice && f.Display != "underline" && len(f.Options) == 0 {
		return nil
	}
	if (!choice && f.Type != "boolean") || len(f.Options) == 0 || len(f.Options) > 100 {
		return invalidField(f, "проверьте количество вариантов")
	}
	codes := make(map[string]bool, len(f.Options))
	for _, option := range f.Options {
		if !documentOptionCode.MatchString(option.GetCode()) || codes[option.Code] || !validCatalogName(option.Label) || strings.TrimSpace(option.Label) == "" {
			return invalidField(f, "проверьте подписи и уникальность кодов вариантов")
		}
		codes[option.Code] = true
	}
	if f.Type == "boolean" {
		if len(codes) != 2 || !codes["true"] || !codes["false"] {
			return invalidField(f, "нужны варианты true и false")
		}
	} else if source != nil {
		for _, option := range source.Options {
			delete(codes, option.GetCode())
		}
		if len(codes) != 0 || len(source.Options) != len(f.Options) {
			return invalidField(f, "варианты не соответствуют источнику")
		}
	}
	return nil
}

func emptyDocumentValue(f *api.DocumentField, v *structpb.Value) bool {
	switch value := v.GetKind().(type) {
	case nil, *structpb.Value_NullValue:
		return true
	case *structpb.Value_StringValue:
		return strings.TrimSpace(value.StringValue) == ""
	case *structpb.Value_ListValue:
		return f.Type == "multi" && len(value.ListValue.GetValues()) == 0
	}
	return false
}

func formatDocumentValue(f *api.DocumentField, v *structpb.Value) (*files.RenderField, error) {
	out := &files.RenderField{Name: f.Name, Source: "resolved", Required: f.Required}
	if f.Display == "underline" {
		out.Multiple = f.Type == "multi"
		for _, option := range f.Options {
			out.OptionCodes = append(out.OptionCodes, option.Code)
		}
	}
	if emptyDocumentValue(f, v) {
		return out, nil
	}
	var selected []string
	switch f.Type {
	case "text", "multiline":
		text, ok := v.Kind.(*structpb.Value_StringValue)
		if !ok || strings.ContainsRune(text.StringValue, 0) || (f.Type == "text" && strings.ContainsAny(text.StringValue, "\r\n")) {
			return nil, invalidField(f, "проверьте текст")
		}
		if f.MaxLength > 0 && utf8.RuneCountInString(text.StringValue) > int(f.MaxLength) {
			return nil, invalidField(f, fmt.Sprintf("не более %d символов", f.MaxLength))
		}
		out.Value = text.StringValue
	case "number":
		n, ok := v.Kind.(*structpb.Value_NumberValue)
		if !ok || math.IsNaN(n.NumberValue) || math.IsInf(n.NumberValue, 0) {
			return nil, invalidField(f, "ожидается число")
		}
		if (f.Min != nil && n.NumberValue < *f.Min) || (f.Max != nil && n.NumberValue > *f.Max) {
			return nil, invalidField(f, "число вне допустимого диапазона")
		}
		out.Value = strconv.FormatFloat(n.NumberValue, 'f', -1, 64)
	case "date":
		date, err := time.Parse(time.DateOnly, v.GetStringValue())
		if err != nil || date.Year() == 0 {
			return nil, invalidField(f, "укажите корректную дату")
		}
		out.Value = date.Format("02.01.2006")
	case "boolean":
		b, ok := v.Kind.(*structpb.Value_BoolValue)
		if !ok {
			return nil, invalidField(f, "выберите «Да» или «Нет»")
		}
		if len(f.Options) == 0 {
			out.Value = "Нет"
			if b.BoolValue {
				out.Value = "Да"
			}
		} else {
			selected = []string{strconv.FormatBool(b.BoolValue)}
		}
	case "choice":
		selected = []string{v.GetStringValue()}
	case "multi":
		list := v.GetListValue()
		if list == nil || len(list.Values) > len(f.Options) {
			return nil, invalidField(f, "ожидается список вариантов")
		}
		for _, item := range list.Values {
			selected = append(selected, item.GetStringValue())
		}
	default:
		return nil, invalidField(f, "неизвестный тип")
	}
	if len(selected) != 0 {
		labels := make(map[string]string, len(f.Options))
		for _, option := range f.Options {
			labels[option.Code] = option.Label
		}
		var text []string
		for _, code := range selected {
			label, ok := labels[code]
			if !ok {
				return nil, invalidField(f, "неизвестный или повторяющийся вариант")
			}
			text = append(text, label)
			delete(labels, code)
		}
		out.Value = strings.Join(text, ", ")
		if f.Display == "underline" {
			out.SelectedCodes = selected
		}
	}
	if len(out.Value) > 32<<10 {
		return nil, invalidField(f, "слишком длинное значение")
	}
	return out, nil
}

func prepareDocumentValues(fields []*api.DocumentField, values, manual *structpb.Struct) (*api.DocumentResult, []*files.RenderField, error) {
	result := &api.DocumentResult{Resolved: &structpb.Struct{Fields: make(map[string]*structpb.Value)}}
	render := make([]*files.RenderField, 0, len(fields))
	used := make(map[string]bool)
	editable := make(map[string]bool)
	for _, f := range fields {
		value := f.DefaultValue
		if f.Source != "manual" && f.Source != "constant" {
			used[f.Source] = true
			value = values.GetFields()[f.Source]
		}
		if f.Source == "manual" || (f.Fallback && emptyDocumentValue(f, value)) {
			editable[f.Name] = true
			result.Editable = append(result.Editable, f.Name)
			if input, ok := manual.GetFields()[f.Name]; ok {
				value = input
			}
		}
		formatted, err := formatDocumentValue(f, value)
		if err != nil {
			return nil, nil, err
		}
		render = append(render, formatted)
		if formatted.Value != "" {
			result.Resolved.Fields[f.Name] = value
		} else if f.Required {
			result.Missing = append(result.Missing, f.Name)
		}
	}
	for key := range values.GetFields() {
		if !used[key] {
			return nil, nil, invalidDocument(fmt.Sprintf("Не запрошен источник %q", key))
		}
	}
	for key := range manual.GetFields() {
		if !editable[key] {
			return nil, nil, invalidDocument(fmt.Sprintf("Ручной ввод для поля %q недоступен", key))
		}
	}
	return result, render, nil
}
