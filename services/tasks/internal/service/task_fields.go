package service

import (
	"encoding/base64"
	"errors"
	"fmt"
	"maps"
	"math"
	"mime"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	entity "fesmu/contract/tasks/entity"

	"google.golang.org/protobuf/types/known/structpb"
)

const maxTaskAttachmentBytes = 5 * 1024 * 1024

func validateTaskFields(schema *entity.ServiceFormSchema, fields map[string]*structpb.Value) error {
	known := make(map[string]struct{}, len(schema.Fields))
	attachmentBytes := 0
	for _, definition := range schema.Fields {
		// Room identity is supplied separately and resolved by the server.
		// Leave the code out of known so clients cannot supply a second answer.
		if definition.Type == entity.FormFieldType_FORM_FIELD_TYPE_ROOM {
			continue
		}
		known[definition.Code] = struct{}{}
		value := fields[definition.Code]
		var err error
		if definition.Type == entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT {
			var size int
			size, err = validateTaskAttachments(definition, value, maxTaskAttachmentBytes-attachmentBytes)
			attachmentBytes += size
		} else {
			err = validateTaskField(definition, value)
		}
		if err != nil {
			return fmt.Errorf("%w: field %q: %v", ErrInvalidTask, definition.Code, err)
		}
	}
	for _, f := range schema.Fields {
		if f.AfterTimeField != "" && fields[f.Code] != nil {
			start := fields[f.AfterTimeField].GetStringValue()
			if start == "" || fields[f.Code].GetStringValue() <= start {
				return fmt.Errorf("%w: field %q: время окончания должно быть позже начала", ErrInvalidTask, f.Code)
			}
		}
	}
	for _, code := range slices.Sorted(maps.Keys(fields)) {
		if _, exists := known[code]; !exists {
			return fmt.Errorf("%w: unknown field %q", ErrInvalidTask, code)
		}
	}
	return nil
}

func validateTaskField(field *entity.FormField, value *structpb.Value) error {
	if value == nil {
		if field.GetRequired() {
			return errors.New("value is required")
		}
		return nil
	}

	switch field.Type {
	case entity.FormFieldType_FORM_FIELD_TYPE_ROOM, entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT, entity.FormFieldType_FORM_FIELD_TYPE_LONG_TEXT:
		text, ok := value.Kind.(*structpb.Value_StringValue)
		if !ok || strings.ContainsRune(text.StringValue, 0) {
			return errors.New("expected text")
		}
		if field.GetRequired() && strings.TrimSpace(text.StringValue) == "" {
			return errors.New("value is required")
		}
		if limit := field.GetText().GetMaxLength(); limit > 0 && utf8.RuneCountInString(text.StringValue) > int(limit) {
			return fmt.Errorf("maximum length is %d characters", limit)
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_NUMBER:
		number, ok := value.Kind.(*structpb.Value_NumberValue)
		if !ok || math.IsNaN(number.NumberValue) || math.IsInf(number.NumberValue, 0) {
			return errors.New("expected a finite number")
		}
		if bounds := field.GetNumber(); bounds != nil {
			if bounds.Min != nil && number.NumberValue < *bounds.Min {
				return fmt.Errorf("minimum value is %g", *bounds.Min)
			}
			if bounds.Max != nil && number.NumberValue > *bounds.Max {
				return fmt.Errorf("maximum value is %g", *bounds.Max)
			}
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_TIME:
		s := value.GetStringValue()
		if _, err := time.Parse("15:04", s); err != nil || len(s) != 5 {
			return errors.New("укажите время в формате ЧЧ:ММ")
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_DATE:
		date, ok := value.Kind.(*structpb.Value_StringValue)
		if !ok {
			return errors.New("expected date in YYYY-MM-DD format")
		}
		if _, err := time.Parse(time.DateOnly, date.StringValue); err != nil {
			return errors.New("expected date in YYYY-MM-DD format")
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_BOOLEAN:
		if _, ok := value.Kind.(*structpb.Value_BoolValue); !ok {
			return errors.New("expected true or false")
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE:
		return validateTaskChoices(field, []*structpb.Value{value})
	case entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE:
		list := value.GetListValue()
		if list == nil {
			return errors.New("expected a list of option codes")
		}
		return validateTaskChoices(field, list.Values)
	default:
		return errors.New("unsupported field type")
	}
	return nil
}

func validateTaskAttachments(field *entity.FormField, value *structpb.Value, remaining int) (int, error) {
	if value == nil && !field.GetRequired() {
		return 0, nil
	}
	list := value.GetListValue()
	if list == nil || len(list.Values) == 0 {
		return 0, errors.New("select at least one file")
	}
	settings := field.GetAttachment()
	if len(list.Values) > int(settings.GetMaxFiles()) {
		return 0, errors.New("too many files")
	}
	total := 0
	for _, item := range list.Values {
		file := item.GetStructValue().GetFields()
		name, content := file["name"].GetStringValue(), file["content"].GetStringValue()
		if len(file) != 2 || !validAttachmentName(name) {
			return 0, errors.New("invalid attachment filename")
		}
		if content == "" || len(content) > base64.StdEncoding.EncodedLen(remaining-total) {
			return 0, errors.New("attachments exceed the 5 MiB request limit or are empty")
		}
		data, err := base64.StdEncoding.Strict().DecodeString(content)
		if err != nil || len(data) == 0 || base64.StdEncoding.EncodeToString(data) != content {
			return 0, errors.New("invalid file content")
		}
		total += len(data)
		if total > remaining {
			return 0, errors.New("attachments exceed the 5 MiB request limit")
		}
		if int64(len(data)) > settings.GetMaxFileSizeBytes() {
			return 0, errors.New("file exceeds the configured size limit")
		}
		if !matchesAttachmentType(name, data, settings.GetAllowedMimeTypes()) {
			return 0, errors.New("file type is not allowed")
		}
	}
	return total, nil
}

func validAttachmentName(name string) bool {
	return strings.TrimSpace(name) != "" && len(name) <= 255 && name != "." && name != ".." &&
		!strings.ContainsAny(name, "/\\\x00\r\n")
}

func matchesAttachmentType(name string, data []byte, allowed []string) bool {
	detected, _, _ := mime.ParseMediaType(http.DetectContentType(data))
	byExtension, _, _ := mime.ParseMediaType(mime.TypeByExtension(strings.ToLower(filepath.Ext(name))))
	return mimeAllowed(detected, allowed) ||
		(detected == "application/zip" && strings.HasPrefix(byExtension, "application/vnd.openxmlformats-officedocument.") && mimeAllowed(byExtension, allowed)) ||
		(detected == "text/plain" && strings.HasPrefix(byExtension, "text/") && mimeAllowed(byExtension, allowed))
}

func mimeAllowed(mediaType string, allowed []string) bool {
	group, _, ok := strings.Cut(mediaType, "/")
	return ok && (slices.Contains(allowed, mediaType) || slices.Contains(allowed, group+"/*"))
}

func validateTaskChoices(field *entity.FormField, values []*structpb.Value) error {
	if field.GetRequired() && len(values) == 0 {
		return errors.New("select at least one option")
	}
	allowed := make(map[string]bool, len(field.GetChoice().GetOptions()))
	for _, option := range field.GetChoice().GetOptions() {
		allowed[option.Code] = true
	}
	for _, value := range values {
		code := value.GetStringValue()
		if !allowed[code] {
			return errors.New("expected distinct configured option codes")
		}
		allowed[code] = false
	}
	return nil
}
