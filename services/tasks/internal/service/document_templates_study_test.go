package service

import (
	"testing"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestCertificateRegistryFields(t *testing.T) {
	fields := []*api.DocumentField{
		{Name: "reg", Label: "Номер", SourceKey: "registry.number", Type: "text", Required: true, MaxLength: 1},
		{Name: "registered", Label: "Дата", SourceKey: "registry.date", Type: "text", Required: true, MaxLength: 9},
	}
	if err := validateCertificateFields(fields); err == nil {
		t.Fatal("accepted a field too short for the registration date")
	}
	fields[1].MaxLength = 10
	if err := validateCertificateFields(fields); err != nil {
		t.Fatal(err)
	}
	value := structpb.NewStringValue("10")
	number, err := formatDocumentValue(fields[0], value)
	if err != nil || number.Value != "10" {
		t.Fatalf("registry number: %v, %v", number, err)
	}
	fields[0].SourceKey = ""
	if _, err := formatDocumentValue(fields[0], value); err == nil {
		t.Fatal("accepted overlong manual text")
	}
}

func TestCertificateTaskNumber(t *testing.T) {
	field := &api.DocumentField{Name: "number", Label: "Номер заявки", SourceKey: "order.task_number", Type: "text", Required: true}
	fields := []*api.DocumentField{field}
	for _, value := range []*structpb.Value{nil, structpb.NewStringValue(" ")} {
		field.DefaultValue = value
		if err := validateCertificateFields(fields); err == nil {
			t.Fatal("accepted required task number without a fallback")
		}
	}
	field.DefaultValue = structpb.NewStringValue("Без заявки")
	if err := validateCertificateFields(fields); err != nil {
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
	if err := validateCertificateFields(fields); err != nil {
		t.Fatal(err)
	}
	field.SourceKey = "task.field"
	if err := validateCertificateFields(fields); err == nil {
		t.Fatal("accepted task field in a certificate")
	}
}
