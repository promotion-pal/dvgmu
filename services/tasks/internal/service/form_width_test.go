package service

import (
	"errors"
	"testing"

	entity "fesmu/contract/tasks/entity"
	"google.golang.org/protobuf/encoding/protojson"
)

func TestFormFieldWidth(t *testing.T) {
	field := &entity.FormField{Code: "date", Name: "Дата", Type: entity.FormFieldType_FORM_FIELD_TYPE_DATE}
	schema := &entity.ServiceFormSchema{Fields: []*entity.FormField{field}}
	for _, width := range []entity.FormFieldWidth{entity.FormFieldWidth_FORM_FIELD_WIDTH_AUTO, entity.FormFieldWidth_FORM_FIELD_WIDTH_FULL, entity.FormFieldWidth_FORM_FIELD_WIDTH_HALF} {
		field.Width = width
		_, encoded, err := normalizeServiceForm(schema)
		if err != nil {
			t.Fatal(err)
		}
		var saved entity.ServiceFormSchema
		if err := protojson.Unmarshal([]byte(encoded), &saved); err != nil || len(saved.Fields) != 1 || saved.Fields[0].Width != width {
			t.Fatalf("width %v, schema %s, error %v", width, encoded, err)
		}
	}
	field.Width = 99
	if _, _, err := normalizeServiceForm(schema); !errors.Is(err, ErrInvalidServiceForm) {
		t.Fatalf("unexpected error for invalid width: %v", err)
	}
}
