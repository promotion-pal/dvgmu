package service

import (
	"testing"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestStudyCertificateTaskNumber(t *testing.T) {
	field := &api.DocumentField{Name: "number", Label: "Номер заявки", SourceKey: "order.task_number", Type: "text", Required: true}
	fields := []*api.DocumentField{field}
	for _, value := range []*structpb.Value{nil, structpb.NewStringValue(" ")} {
		field.DefaultValue = value
		if err := validateStudyCertificateFields(fields); err == nil {
			t.Fatal("accepted required task number without a fallback")
		}
	}
	field.DefaultValue = structpb.NewStringValue("Без заявки")
	if err := validateStudyCertificateFields(fields); err != nil {
		t.Fatal(err)
	}
	values, err := printValues(fields, nil, nil, 1)
	if err != nil {
		t.Fatal(err)
	}
	result, _, err := prepareDocumentValues(fields, values)
	if err != nil || result.Resolved.Fields["number"].GetStringValue() != "Без заявки" {
		t.Fatalf("missing task number fallback: %v, %v", result, err)
	}
	field.Required, field.DefaultValue = false, nil
	if err := validateStudyCertificateFields(fields); err != nil {
		t.Fatal(err)
	}
	field.SourceKey = "task.field"
	if err := validateStudyCertificateFields(fields); err == nil {
		t.Fatal("accepted task field in a study certificate")
	}
}
