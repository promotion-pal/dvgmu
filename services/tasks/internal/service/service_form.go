package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

var ErrInvalidServiceForm = errors.New("invalid service form")

var attachmentMIMEPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9!#$&^_.+-]*/([a-z0-9][a-z0-9!#$&^_.+-]*|\*)$`)

type ServiceFormService struct {
	storage *storage.ServiceFormStorage
}

func NewServiceFormService(storage *storage.ServiceFormStorage) *ServiceFormService {
	return &ServiceFormService{storage: storage}
}

func (s *ServiceFormService) Get(ctx context.Context, serviceID int64) (*entity.ServiceFormSchema, int64, error) {
	if serviceID <= 0 {
		return nil, 0, fmt.Errorf("%w: service_id must be positive", ErrInvalidServiceForm)
	}
	form, err := s.storage.Get(ctx, serviceID)
	if err != nil {
		return nil, 0, err
	}
	var schema entity.ServiceFormSchema
	if err := protojson.Unmarshal([]byte(form.Schema), &schema); err != nil {
		return nil, 0, fmt.Errorf("decode stored form schema: %w", err)
	}
	if err := storage.ResolveBooking(&schema, form.HasBooking); err != nil {
		return nil, 0, err
	}
	return &schema, form.Version, nil
}

func (s *ServiceFormService) RoomPolicy(ctx context.Context, id int64) (models.ServiceRoomMode, []models.ServiceRoom, error) {
	return s.storage.RoomPolicy(ctx, id)
}

func (s *ServiceFormService) Update(ctx context.Context, serviceID, expectedVersion int64, input *entity.ServiceFormSchema) (*entity.ServiceFormSchema, int64, error) {
	if serviceID <= 0 || expectedVersion < 0 || expectedVersion == math.MaxInt64 || input == nil {
		return nil, 0, fmt.Errorf("%w: provide service_id, a valid version and a schema", ErrInvalidServiceForm)
	}
	schema, encoded, err := normalizeServiceForm(input)
	if err != nil {
		return nil, 0, err
	}
	version, err := s.storage.Replace(ctx, serviceID, expectedVersion, encoded, schema.GetBasic().GetDescriptionHidden(), checkPublishedPDF(schema))
	return schema, version, err
}

func checkPublishedPDF(schema *entity.ServiceFormSchema) storage.FormPDFCheck {
	return func(id int64, draft *api.DocumentDraft) error {
		if !slices.Contains(draft.AutoPdfServiceIds, id) {
			return nil
		}
		for _, f := range draft.Fields {
			if f.SourceKey != "task.field" || !needsRequiredTaskAnswer(f) {
				continue
			}
			code := f.TaskFields[strconv.FormatInt(id, 10)]
			if _, err := validateTaskFieldBinding(f, code, schema, true); err != nil {
				return fmt.Errorf("%w: поле «%s» используется в опубликованном шаблоне «%s». Сначала измените привязку или задайте значение по умолчанию и опубликуйте шаблон", ErrInvalidServiceForm, code, draft.Title)
			}
		}
		return nil
	}
}

func normalizeServiceForm(input *entity.ServiceFormSchema) (*entity.ServiceFormSchema, string, error) {
	schema := proto.CloneOf(input)
	schema.Booking = nil // Derived from workflow actions on read.
	if err := validateFormFields(schema.Fields); err != nil {
		return nil, "", fmt.Errorf("%w: %v", ErrInvalidServiceForm, err)
	}
	if err := normalizeBasicFields(schema); err != nil {
		return nil, "", err
	}
	slices.SortFunc(schema.Fields, func(a, b *entity.FormField) int {
		if a.SortOrder != b.SortOrder {
			if a.SortOrder < b.SortOrder {
				return -1
			}
			return 1
		}
		return strings.Compare(a.Code, b.Code)
	})
	encoded, err := protojson.Marshal(schema)
	return schema, string(encoded), err
}

func validateFormFields(fields []*entity.FormField) error {
	codes := make(map[string]struct{}, len(fields))
	hasRoom := false
	for i, field := range fields {
		if field == nil {
			return fmt.Errorf("field %d is required", i+1)
		}
		if _, ok := entity.FormFieldWidth_name[int32(field.Width)]; !ok {
			return fmt.Errorf("field %d has an invalid width", i+1)
		}
		field.Code = strings.TrimSpace(field.Code)
		field.Name = strings.TrimSpace(field.Name)
		if !catalogCodePattern.MatchString(field.Code) || !validCatalogName(field.Name) {
			return fmt.Errorf("field %d has an invalid code or name", i+1)
		}
		if _, exists := codes[field.Code]; exists {
			return fmt.Errorf("duplicate field code %q", field.Code)
		}
		codes[field.Code] = struct{}{}
		for _, code := range field.RoomTypeCodes {
			if field.Type != entity.FormFieldType_FORM_FIELD_TYPE_ROOM || strings.TrimSpace(code) == "" {
				return errors.New("invalid room type filter")
			}
		}
		if field.Type == entity.FormFieldType_FORM_FIELD_TYPE_ROOM {
			if hasRoom {
				return errors.New("only one room field is allowed")
			}
			hasRoom = true
		}
		field.Required = proto.Bool(field.GetRequired())
		if err := validateFieldSettings(field); err != nil {
			return fmt.Errorf("field %q: %w", field.Code, err)
		}
	}
	for _, f := range fields {
		if f.AfterTimeField == "" {
			continue
		}
		valid := false
		for _, start := range fields {
			if start.Code == f.AfterTimeField && start.AfterTimeField == "" && start.Type == entity.FormFieldType_FORM_FIELD_TYPE_TIME {
				valid = true
				break
			}
		}
		if !valid || f.Type != entity.FormFieldType_FORM_FIELD_TYPE_TIME {
			return fmt.Errorf("field %q: выберите время начала интервала", f.Code)
		}
	}
	return nil
}

func validateFieldSettings(field *entity.FormField) error {
	if field.Settings != nil &&
		field.GetText() == nil && field.GetNumber() == nil && field.GetChoice() == nil && field.GetAttachment() == nil {
		return errors.New("settings must contain a value")
	}
	switch field.Type {
	case entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT, entity.FormFieldType_FORM_FIELD_TYPE_LONG_TEXT:
		if field.Settings != nil && (field.GetText() == nil || field.GetText().MaxLength <= 0) {
			return errors.New("text settings require a positive max_length")
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_NUMBER:
		if field.Settings != nil && field.GetNumber() == nil {
			return errors.New("number field requires number settings")
		}
		if number := field.GetNumber(); number != nil {
			min, max := number.GetMin(), number.GetMax()
			if math.IsNaN(min) || math.IsNaN(max) || math.IsInf(min, 0) || math.IsInf(max, 0) ||
				(number.Min != nil && number.Max != nil && min > max) {
				return errors.New("number bounds must be finite and min must not exceed max")
			}
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_ROOM, entity.FormFieldType_FORM_FIELD_TYPE_TIME, entity.FormFieldType_FORM_FIELD_TYPE_DATE, entity.FormFieldType_FORM_FIELD_TYPE_BOOLEAN:
		if field.Settings != nil {
			return errors.New("this field type has no settings")
		}
	case entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE, entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE:
		return validateChoiceSettings(field.GetChoice())
	case entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT:
		return validateAttachmentSettings(field.GetAttachment())
	default:
		return errors.New("unknown field type")
	}
	return nil
}

func validateChoiceSettings(choice *entity.FormChoiceSettings) error {
	if choice == nil || len(choice.Options) == 0 {
		return errors.New("at least one choice option is required")
	}
	codes := make(map[string]struct{}, len(choice.Options))
	for _, option := range choice.Options {
		if option == nil {
			return errors.New("choice option is required")
		}
		option.Code = strings.TrimSpace(option.Code)
		option.Name = strings.TrimSpace(option.Name)
		if !catalogCodePattern.MatchString(option.Code) || !validCatalogName(option.Name) {
			return errors.New("invalid choice option code or name")
		}
		if _, exists := codes[option.Code]; exists {
			return fmt.Errorf("duplicate choice option %q", option.Code)
		}
		codes[option.Code] = struct{}{}
	}
	return nil
}

func validateAttachmentSettings(attachment *entity.FormAttachmentSettings) error {
	if attachment == nil || attachment.MaxFiles <= 0 ||
		len(attachment.AllowedMimeTypes) == 0 {
		return errors.New("allowed MIME types and max_files are required")
	}
	// Keep the legacy field consistent for older clients. The limit applies to the whole request.
	attachment.MaxFileSizeBytes = maxTaskAttachmentBytes
	types := make(map[string]struct{}, len(attachment.AllowedMimeTypes))
	for i, value := range attachment.AllowedMimeTypes {
		value = strings.ToLower(strings.TrimSpace(value))
		if !attachmentMIMEPattern.MatchString(value) {
			return fmt.Errorf("invalid MIME type %q", value)
		}
		if _, exists := types[value]; exists {
			return fmt.Errorf("duplicate MIME type %q", value)
		}
		types[value] = struct{}{}
		attachment.AllowedMimeTypes[i] = value
	}
	return nil
}
