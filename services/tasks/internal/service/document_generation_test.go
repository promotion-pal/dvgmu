package service

import (
	"slices"
	"testing"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
)

func TestPublishedFieldsUseFrozenSources(t *testing.T) {
	t.Setenv("TASKS_DOCUMENT_CATALOG", `{"scenarios":[{"target":{"module":"library","scenario":"return","purpose":"receipt"},"moduleLabel":"Библиотека","scenarioLabel":"Возврат","purposeLabel":"Квитанция","sources":[{"key":"book.title","type":"text","label":"Название"}]}]}`)
	target := &api.DocumentTarget{Module: "library", Scenario: "return", Purpose: "receipt"}
	draft := &api.DocumentDraft{
		Html:      "<p>{{title}}</p>",
		Fields:    []*api.DocumentField{{Name: "title", Label: "Название", Type: "text", Source: "manual", Required: true}},
		Scenarios: []*api.ScenarioBinding{{Target: target, Sources: map[string]string{"title": "book.title"}}},
	}
	if err := freezeScenarios(draft); err != nil {
		t.Fatal(err)
	}
	snapshot := proto.CloneOf(draft)
	draft.Fields[0].Name = "changed"
	t.Setenv("TASKS_DOCUMENT_CATALOG", "")
	if _, err := (DocumentTemplates{}).Sources(target); err == nil {
		t.Fatal("example still in catalog")
	}
	fields, err := publishedFields(snapshot, target)
	if err != nil || len(fields) != 1 || fields[0].Source != "book.title" || fields[0].Name != "title" {
		t.Fatalf("unexpected published fields: %v %v", fields, err)
	}
	result, err := fillDocument(t.Context(), snapshot, fields, nil, nil, true)
	if err != nil || !slices.Equal(result.Missing, []string{"title"}) || len(result.Editable) != 0 {
		t.Fatalf("unexpected required fields: %v %v", result, err)
	}
	values := documentInputs(t, map[string]any{"book.title": "Анатомия"})
	result, err = fillDocument(t.Context(), snapshot, fields, values, nil, true)
	if err != nil || result.Resolved.Fields["title"].GetStringValue() != "Анатомия" {
		t.Fatalf("unexpected published values: %v %v", result, err)
	}
	if _, err := fillDocument(t.Context(), snapshot, fields, values, documentInputs(t, map[string]any{"title": "Другое"}), true); err == nil {
		t.Fatal("manual override accepted for automatic source")
	}
	if _, err := publishedFields(snapshot, nil); err == nil {
		t.Fatal("missing scenario accepted")
	}
	target.Purpose = "other"
	if _, err := publishedFields(snapshot, target); err == nil {
		t.Fatal("unpublished scenario accepted")
	}
}

func TestPublishedFieldsWithoutScenario(t *testing.T) {
	snapshot := &api.DocumentDraft{Fields: []*api.DocumentField{
		{Name: "year", Label: "Год", Type: "number", Source: "system.year"},
		{Name: "name", Label: "Имя", Type: "text", Source: "manual"},
	}}
	fields, err := publishedFields(snapshot, nil)
	if err != nil || len(fields) != 2 || fields[0].Source != "system.year" || fields[1].Source != "manual" {
		t.Fatalf("unexpected fields: %v %v", fields, err)
	}
}
