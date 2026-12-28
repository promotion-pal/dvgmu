package service

import (
	"encoding/base64"
	"strings"
	"testing"

	entity "fesmu/contract/tasks/entity"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestValidateTaskAttachments(t *testing.T) {
	required := true
	field := &entity.FormField{
		Type:     entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT,
		Required: &required,
		Settings: &entity.FormField_Attachment{
			Attachment: &entity.FormAttachmentSettings{
				AllowedMimeTypes: []string{"application/pdf"},
				MaxFiles:         1,
				MaxFileSizeBytes: 1, // Legacy per-file limits are ignored.
			},
		},
	}
	attachment := func(name, data string) *structpb.Value {
		return structpb.NewStructValue(&structpb.Struct{Fields: map[string]*structpb.Value{
			"name":    structpb.NewStringValue(name),
			"content": structpb.NewStringValue(base64.StdEncoding.EncodeToString([]byte(data))),
		}})
	}
	files := func(values ...*structpb.Value) *structpb.Value {
		return structpb.NewListValue(&structpb.ListValue{Values: values})
	}
	pdf := attachment("test.pdf", "%PDF-1.4")
	tests := []struct {
		name      string
		value     *structpb.Value
		remaining int
		want      string
	}{
		{name: "valid PDF above old limit", value: files(pdf), remaining: 16},
		{name: "missing required file", remaining: 16, want: "at least one"},
		{name: "exceeds file count", value: files(pdf, pdf), remaining: 16, want: "too many"},
		{name: "exceeds remaining total size", value: files(pdf), remaining: 7, want: "request limit"},
		{name: "extension differs from content", value: files(attachment("test.pdf", "plain text")), remaining: 16, want: "type is not allowed"},
		{name: "path components", value: files(attachment("../test.pdf", "%PDF-1.4")), remaining: 16, want: "filename"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			size, err := validateTaskAttachments(field, tt.value, tt.remaining)
			if tt.want == "" {
				if err != nil || size != len("%PDF-1.4") {
					t.Fatalf("validateTaskAttachments() = %d, %v", size, err)
				}
			} else if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("validateTaskAttachments() error = %v, want %q", err, tt.want)
			}
		})
	}
}

func TestSharedAttachmentLimit(t *testing.T) {
	attachment := func(code string) *entity.FormField {
		settings := &entity.FormAttachmentSettings{MaxFiles: 1, AllowedMimeTypes: []string{"application/pdf"}}
		if err := validateAttachmentSettings(settings); err != nil || settings.MaxFileSizeBytes != maxTaskAttachmentBytes {
			t.Fatalf("default limit: %v, %v", settings, err)
		}
		return &entity.FormField{Code: code, Type: entity.FormFieldType_FORM_FIELD_TYPE_ATTACHMENT, Settings: &entity.FormField_Attachment{Attachment: settings}}
	}
	schema := &entity.ServiceFormSchema{Fields: []*entity.FormField{attachment("a"), attachment("b")}}
	file := func(size int) *structpb.Value {
		data := []byte("%PDF-1.4" + strings.Repeat(" ", size-8))
		v, err := structpb.NewValue([]any{map[string]any{"name": "file.pdf", "content": base64.StdEncoding.EncodeToString(data)}})
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	fields := map[string]*structpb.Value{"a": file(maxTaskAttachmentBytes - 8), "b": file(8)}
	if err := validateTaskFields(schema, fields); err != nil {
		t.Fatal(err)
	}
	fields["b"] = file(9)
	if err := validateTaskFields(schema, fields); err == nil || !strings.Contains(err.Error(), "request limit") {
		t.Fatalf("expected shared limit, got %v", err)
	}
}
