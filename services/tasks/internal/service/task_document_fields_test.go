package service

import (
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

func documentTestForm() *entity.ServiceFormSchema {
	options := &entity.FormField_Choice{Choice: &entity.FormChoiceSettings{Options: []*entity.FormChoiceOption{
		{Code: "red", Name: "Марс"}, {Code: "blue", Name: "Нептун"},
	}}}
	return &entity.ServiceFormSchema{Fields: []*entity.FormField{
		{Code: "visitor", Type: entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT},
		{Code: "notes", Type: entity.FormFieldType_FORM_FIELD_TYPE_LONG_TEXT},
		{Code: "guests", Type: entity.FormFieldType_FORM_FIELD_TYPE_NUMBER},
		{Code: "day", Type: entity.FormFieldType_FORM_FIELD_TYPE_DATE},
		{Code: "start", Type: entity.FormFieldType_FORM_FIELD_TYPE_TIME},
		{Code: "flash", Type: entity.FormFieldType_FORM_FIELD_TYPE_BOOLEAN},
		{Code: "planet", Type: entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE, Settings: options},
		{Code: "route", Type: entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE, Settings: options},
		{Code: "scan", Type: entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT},
	}}
}

func TestDocumentTaskAnswers(t *testing.T) {
	task := models.Task{
		Title: "Ночной сеанс", Number: "З-00017", Result: proto.String("Одобрено"),
		Description: "Главный зал\r\nВход с улицы", CreatedAt: time.Date(2026, 12, 31, 14, 5, 0, 0, time.UTC),
		ExtraFields: `{"visitor":"Иван","notes":"Один\nДва","guests":0,"day":"2028-02-29","start":"08:01","flash":false,"planet":"red","route":["blue","red"],"scan":[{"name":"test","content":"dGVzdA=="}]}`,
	}
	schema := documentTestForm()
	resolve := taskFieldResolver(task, schema)
	for _, tt := range []struct {
		code, kind string
		want       any
	}{
		{"@title", "text", task.Title}, {"@number", "text", "З-00017"},
		{"@result", "text", "Одобрено"}, {"@description", "multiline", task.Description},
		{"@description", "text", "Главный зал Вход с улицы"},
		{"@date", "text", "01.01.2027"}, {"@date", "date", "2027-01-01"},
		{"visitor", "text", "Иван"}, {"notes", "text", "Один Два"}, {"notes", "multiline", "Один\nДва"},
		{"guests", "text", "0"}, {"guests", "number", float64(0)}, {"start", "text", "08:01"},
		{"day", "date", "2028-02-29"}, {"day", "multiline", "29.02.2028"},
		{"flash", "boolean", false}, {"flash", "text", "Нет"},
		{"planet", "text", "Марс"}, {"route", "multiline", "Нептун, Марс"},
	} {
		f := &api.DocumentField{Name: "variable", Label: "Данные", Type: tt.kind}
		if _, err := validateTaskFieldBinding(f, tt.code, schema, false); err != nil {
			t.Fatal(err)
		}
		got, err := resolve(f, tt.code)
		if err != nil || got.AsInterface() != tt.want {
			t.Errorf("%s -> %s: got %v / %v, want %v", tt.code, tt.kind, got, err, tt.want)
		}
	}
}

func TestDocumentTaskEmptyAnswers(t *testing.T) {
	f := &api.DocumentField{Name: "entry", Label: "Значение", Type: "text", DefaultValue: structpb.NewStringValue("Запасное")}
	resolve := taskFieldResolver(models.Task{ExtraFields: `{"route":[],"visitor":"   ","guests":null}`}, documentTestForm())
	for _, code := range []string{"@date", "@title", "@result", "@description", "@number", "visitor", "route", "guests", "day", "new_field"} {
		if got, err := resolve(f, code); err != nil || got != nil {
			t.Errorf("%s: expected no override, got %v / %v", code, got, err)
		}
	}
}

func TestDocumentTaskInvalidBindings(t *testing.T) {
	schema := documentTestForm()
	for code, kind := range map[string]string{
		"@number": "number", "@title": "date", "@date": "boolean", "@missing": "text",
		"scan": "multiline", "unknown": "text", "planet": "choice", "route": "multi",
		"start": "number", "guests": "date", "day": "boolean", "flash": "number", "": "text",
	} {
		f := &api.DocumentField{Name: "variable", Label: "Данные", Type: kind}
		if _, err := validateTaskFieldBinding(f, code, schema, true); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), f.Label) {
			t.Errorf("accepted %s -> %s: %v", code, kind, err)
		}
	}
	f := &api.DocumentField{Name: "variable", Label: "Данные", Type: "text"}
	for code, raw := range map[string]string{
		"scan": `{"scan":"private"}`, "planet": `{"planet":"unknown"}`, "route": `{"route":["red","red"]}`,
		"start": `{"start":"32:13"}`, "day": `{"day":"2026-02-29"}`, "guests": `{"guests":"1"}`,
		"flash": `{"flash":0}`, "visitor": `[`, "@missing": `{}`, "": `{}`,
	} {
		if got, err := taskFieldResolver(models.Task{ExtraFields: raw}, schema)(f, code); got != nil || connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("accepted %s: %v / %v", code, got, err)
		}
	}
}

func TestAutomaticTaskDocumentRequiresAnswerOrDefault(t *testing.T) {
	schema := documentTestForm()
	schema.Fields[0].Required = proto.Bool(true)
	for _, tt := range []struct {
		name, code, kind    string
		required, automatic bool
		fallback            *structpb.Value
		wantError           bool
	}{
		{name: "optional field", code: "guests", kind: "number", required: true, automatic: true, wantError: true},
		{name: "description", code: "@description", kind: "text", required: true, automatic: true, wantError: true},
		{name: "required answer", code: "visitor", kind: "text", required: true, automatic: true},
		{name: "result", code: "@result", kind: "text", required: true, automatic: true},
		{name: "zero fallback", code: "guests", kind: "number", required: true, automatic: true, fallback: structpb.NewNumberValue(0)},
		{name: "false fallback", code: "flash", kind: "boolean", required: true, automatic: true, fallback: structpb.NewBoolValue(false)},
		{name: "whitespace fallback", code: "notes", kind: "text", required: true, automatic: true, fallback: structpb.NewStringValue(" "), wantError: true},
		{name: "optional PDF field", code: "notes", kind: "text", automatic: true},
		{name: "automatic PDF off", code: "notes", kind: "text", required: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			f := &api.DocumentField{Name: "entry", Label: "Значение", Type: tt.kind, Required: tt.required, DefaultValue: tt.fallback}
			_, err := validateTaskFieldBinding(f, tt.code, schema, tt.automatic)
			if tt.wantError && (connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "задайте значение по умолчанию")) {
				t.Fatalf("unexpected error: %v", err)
			}
			if !tt.wantError && err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestDocumentTaskIncompatibleHistoricalAnswer(t *testing.T) {
	resolve := taskFieldResolver(models.Task{ExtraFields: `{"visitor":"42"}`}, documentTestForm())
	f := &api.DocumentField{Name: "entry", Label: "Значение", Type: "number", Required: true}
	if _, err := resolve(f, "visitor"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("expected a compatibility error without a default: %v", err)
	}
	f.DefaultValue = structpb.NewNumberValue(0)
	if got, err := resolve(f, "visitor"); got != nil || err != nil {
		t.Fatalf("historical answer replaced the default: %v / %v", got, err)
	}
	f.DefaultValue, f.Required = nil, false
	if got, err := resolve(f, "visitor"); got != nil || err != nil {
		t.Fatalf("historical answer filled an optional incompatible field: %v / %v", got, err)
	}
}

func TestTaskAnswerLimits(t *testing.T) {
	schema := documentTestForm()
	for _, field := range schema.Fields {
		field.Required = proto.Bool(true)
	}
	schema.Fields[0].Settings = &entity.FormField_Text{Text: &entity.FormTextSettings{MaxLength: 12}}
	schema.Fields[2].Settings = &entity.FormField_Number{Number: &entity.FormNumberSettings{Min: proto.Float64(-1), Max: proto.Float64(5)}}
	for _, tt := range []struct {
		code  string
		limit int32
		ok    bool
	}{
		{"visitor", 12, true}, {"visitor", 11, false}, {"notes", 10, false}, {"@result", 3999, false}, {"@result", 4000, true}, {"planet", 6, true}, {"route", 11, false}, {"route", 12, true},
	} {
		f := &api.DocumentField{Type: "text", Required: true, MaxLength: tt.limit}
		if _, err := validateTaskFieldBinding(f, tt.code, schema, true); (err == nil) != tt.ok {
			t.Errorf("%s %d: %v", tt.code, tt.limit, err)
		}
	}
	for _, tt := range []struct {
		min, max float64
		ok       bool
	}{{-1, 5, true}, {0, 5, false}, {-1, 4, false}} {
		f := &api.DocumentField{Type: "number", Required: true, Min: &tt.min, Max: &tt.max}
		if _, err := validateTaskFieldBinding(f, "guests", schema, true); (err == nil) != tt.ok {
			t.Errorf("%v: %v", tt, err)
		}
	}
}

func TestTaskHistoricalAttachmentUsesDefault(t *testing.T) {
	resolve := taskFieldResolver(models.Task{ExtraFields: `{"scan":[{"name":"test","content":"dGVzdA=="}]}`}, documentTestForm())
	f := &api.DocumentField{Type: "text", Required: true, DefaultValue: structpb.NewStringValue("Нет данных")}
	if v, err := resolve(f, "scan"); v != nil || err != nil {
		t.Fatalf("attachment override: %v, %v", v, err)
	}
	f.DefaultValue = nil
	f.Required = false
	if v, err := resolve(f, "scan"); v != nil || err != nil {
		t.Fatalf("optional attachment: %v, %v", v, err)
	}
}
