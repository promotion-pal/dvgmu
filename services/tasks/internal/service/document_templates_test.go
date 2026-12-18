package service

import (
	"slices"
	"testing"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestDocumentScenarioOverrides(t *testing.T) {
	t.Setenv("TASKS_DOCUMENT_CATALOG", "")
	draft := &api.DocumentDraft{
		Fields: []*api.DocumentField{{Name: "text", Label: "Текст", Source: "form.reason", Type: "text", Required: true}},
		Scenarios: []*api.ScenarioBinding{
			{Target: &api.DocumentTarget{Module: "tasks", Scenario: "example", Purpose: "application"}},
			{Target: &api.DocumentTarget{Module: "certificates", Scenario: "study", Purpose: "main"}, Sources: map[string]string{"text": "certificate.orderNumber"}},
		},
	}
	if err := freezeScenarios(draft); err != nil {
		t.Fatal(err)
	}
	first, second := draft.Scenarios[0].Snapshot, draft.Scenarios[1].Snapshot
	if len(first) != 1 || first[0].Key != "form.reason" || len(second) != 1 || second[0].Key != "certificate.orderNumber" || draft.Fields[0].Source != "form.reason" {
		t.Fatalf("unexpected snapshots %v", draft)
	}
	for _, bad := range []map[string]string{{"text": "mdm.passport"}, {"unexpected": "mdm.first_name"}, {"text": "form."}, {"text": "form.reason"}, {"text": "study.course"}} {
		draft.Scenarios[1].Sources = bad
		if err := freezeScenarios(draft); err == nil {
			t.Errorf("accepted %v", bad)
		}
	}
	draft.Scenarios[1] = draft.Scenarios[0]
	if err := freezeScenarios(draft); err == nil {
		t.Error("accepted duplicate example")
	}
}

func TestDocumentWithoutScenario(t *testing.T) {
	s := DocumentTemplates{}
	sources, err := s.Sources(&api.DocumentTarget{})
	if err != nil || len(sources) != 2 || sources[0].Key != "system.today" || sources[1].Key != "system.year" {
		t.Fatalf("base sources %v %v", sources, err)
	}
	draft := &api.DocumentDraft{Fields: []*api.DocumentField{
		{Name: "answer", Label: "Ответ", Type: "text", Source: "manual", Required: true},
		{Name: "title", Label: "Название", Type: "text", Source: "constant", DefaultValue: structpb.NewStringValue("Пример")},
		{Name: "year", Label: "Год", Type: "number", Source: "system.year"},
	}}
	if err := freezeScenarios(draft); err != nil {
		t.Fatal(err)
	}
	req := &api.PreviewDocumentRequest{Draft: draft, PrepareOnly: true}
	result, err := s.Preview(t.Context(), req)
	if err != nil || !slices.Equal(result.Missing, []string{"answer"}) || !slices.Equal(result.Editable, result.Missing) || result.Resolved.Fields["year"].GetNumberValue() == 0 || result.Resolved.Fields["title"].GetStringValue() != "Пример" {
		t.Fatalf("unexpected result %v %v", result, err)
	}
	req.Target = &api.DocumentTarget{Module: "tasks", Scenario: "example", Purpose: "application"}
	if _, err := s.Preview(t.Context(), req); err == nil {
		t.Fatal("accepted unrelated scenario")
	}
	req.Target = nil
	for _, key := range []string{"form.reason", "mdm.full_name", "system.year"} {
		draft.Fields[0].Source = key
		if err := freezeScenarios(draft); err == nil {
			t.Errorf("publication accepted invalid source %s", key)
		}
		if _, err := s.Preview(t.Context(), req); err == nil {
			t.Errorf("preview accepted invalid source %s", key)
		}
	}
}
