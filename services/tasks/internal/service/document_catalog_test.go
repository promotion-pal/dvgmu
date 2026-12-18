package service

import (
	"testing"
	"time"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestDocumentCatalog(t *testing.T) {
	t.Setenv("TASKS_DOCUMENT_CATALOG", "")
	catalog, err := documentCatalog()
	if err != nil {
		t.Fatal(err)
	}
	sources, err := findSources(catalog, &api.DocumentTarget{Module: "tasks", Scenario: "example", Purpose: "letter"})
	if err != nil {
		t.Fatal(err)
	}
	seen := false
	for _, s := range sources {
		if s.Key == "certificate.scholarship" || s.Key == "form.scan" {
			t.Fatalf("unavailable source %v", s)
		}
		if s.Key == "form.kind" && s.Type == "multi" && s.Options[0].Code == "copy" {
			seen = true
		}
	}
	if !seen {
		t.Fatal("missing choice field")
	}
	const custom = `{"scenarios":[{"target":{"module":"library","scenario":"return","purpose":"receipt"},"moduleLabel":"Библиотека","scenarioLabel":"Возврат","purposeLabel":"Квитанция","sources":[{"key":"book.title","type":"text","label":"Название"}]}]}`
	catalog, err = extendDocumentCatalog(catalog, custom)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = extendDocumentCatalog(catalog, custom); err == nil {
		t.Fatal("duplicate target accepted")
	}
	customSources, err := findSources(catalog, &api.DocumentTarget{Module: "library", Scenario: "return", Purpose: "receipt"})
	if err != nil || len(customSources) != 3 || customSources[2].Key != "book.title" {
		t.Fatalf("custom sources %v %v", customSources, err)
	}
}

func TestSystemDocumentFields(t *testing.T) {
	fields := []*api.DocumentField{{Source: "system.today"}, {Source: "system.year"}}
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	values, err := supplySystemValues(fields, nil, now)
	if err != nil || values.Fields["system.today"].GetStringValue() != "2026-01-01" || values.Fields["system.year"].GetNumberValue() != 2026 {
		t.Fatalf("unexpected values %v %v", values, err)
	}
	if _, err = supplySystemValues(fields, &structpb.Struct{Fields: map[string]*structpb.Value{"system.year": structpb.NewNumberValue(1999)}}, now); err == nil {
		t.Fatal("accepted forged year")
	}
}
