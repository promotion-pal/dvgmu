package service

import (
	"math"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

func documentInputs(t *testing.T, data map[string]any) *structpb.Struct {
	t.Helper()
	v, err := structpb.NewStruct(data)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestDocumentValues(t *testing.T) {
	funding := []*api.DocumentOption{{Code: "budget", Label: "Бюджет"}, {Code: "contract", Label: "Договор"}}
	fields := []*api.DocumentField{
		{Name: "student", Label: "Получатель", Type: "text", Required: true},
		{Name: "copies", Label: "Копии", Type: "number", Required: true, Min: proto.Float64(0)},
		{Name: "date", Label: "Дата", Type: "date"},
		{Name: "scholarship", Label: "Стипендия", Type: "boolean", Required: true, Display: "underline",
			Options: []*api.DocumentOption{{Code: "true", Label: "получает"}, {Code: "false", Label: "не получает"}}},
		{Name: "funding", Label: "Оплата", Type: "choice", Display: "underline", Options: funding},
		{Name: "documents", Label: "Документы", Type: "multi", Display: "underline",
			Options: []*api.DocumentOption{{Code: "a", Label: "Справка"}, {Code: "b", Label: "Акт"}, {Code: "c", Label: "Приказ"}}},
		{Name: "body", Label: "Текст", Type: "multiline", MaxLength: 4, DefaultValue: structpb.NewStringValue("Я\n<Б")},
		{Name: "stamp", Label: "Печать", Type: "boolean", DefaultValue: structpb.NewBoolValue(false)},
		{Name: "name", Label: "Подпись", Type: "text"},
	}
	if err := validateDocumentFields(fields); err != nil {
		t.Fatal(err)
	}
	values := documentInputs(t, map[string]any{
		"student": "Иванов", "date": "2024-02-29", "scholarship": false, "funding": "budget", "copies": 0, "documents": []any{"c", "a"}, "name": "Иванов",
	})
	result, render, err := prepareDocumentValues(fields, values)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Missing) != 0 ||
		result.Resolved.AsMap()["scholarship"] != false || result.Resolved.AsMap()["copies"] != float64(0) ||
		result.Resolved.AsMap()["date"] != "2024-02-29" {
		t.Fatalf("unexpected result %v", result)
	}
	for i, want := range []string{"Иванов", "0", "29.02.2024", "не получает", "Бюджет", "Приказ, Справка", "Я\n<Б", "Нет", "Иванов"} {
		got := render[i]
		if got.Source != "resolved" || got.Value != want || got.Required != fields[i].Required || got.Name != fields[i].Name {
			t.Errorf("render item %d = %v, want %q", i, got, want)
		}
	}
	if !slices.Equal(render[3].SelectedCodes, []string{"false"}) || !slices.Equal(render[4].SelectedCodes, []string{"budget"}) ||
		!slices.Equal(render[5].OptionCodes, []string{"a", "b", "c"}) || !slices.Equal(render[5].SelectedCodes, []string{"c", "a"}) ||
		!render[5].Multiple || render[4].Multiple || len(render[7].OptionCodes) != 0 {
		t.Fatalf("unexpected options %v", render)
	}
}

func TestDocumentValuesMissingAndDefaults(t *testing.T) {
	fields := []*api.DocumentField{
		{Name: "course", Type: "number", Required: true},
		{Name: "note", Type: "text", Required: true, DefaultValue: structpb.NewStringValue("Пример")},
		{Name: "choices", Type: "multi", Display: "underline", Options: []*api.DocumentOption{{Code: "a", Label: "А"}}},
		{Name: "name", Type: "text", Required: true},
	}
	values := documentInputs(t, map[string]any{"course": nil, "choices": []any{}, "name": "  ", "note": nil})
	result, render, err := prepareDocumentValues(fields, values)
	if err != nil ||
		!slices.Equal(result.Missing, []string{"course", "note", "name"}) || len(result.Resolved.Fields) != 0 ||
		!slices.Equal(render[2].OptionCodes, []string{"a"}) || len(render[2].SelectedCodes) != 0 || render[2].Value != "" {
		t.Fatalf("unexpected missing values %v, %v, %v", result, render, err)
	}
	result, _, err = prepareDocumentValues(fields, documentInputs(t, map[string]any{"course": 2}))
	if err != nil || !slices.Equal(result.Missing, []string{"name"}) || result.Resolved.AsMap()["course"] != float64(2) ||
		result.Resolved.AsMap()["note"] != "Пример" {
		t.Fatalf("unexpected default %v, %v", result, err)
	}
}

func TestDocumentValuesRejectUnknownKeys(t *testing.T) {
	fields := []*api.DocumentField{{Name: "name", Type: "text"}}
	for _, key := range []string{"unknown", "form.name", "system.today"} {
		if _, _, err := prepareDocumentValues(fields, documentInputs(t, map[string]any{key: nil})); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("accepted %q: %v", key, err)
		}
	}
}

func TestDocumentValuesRejectMalformedFields(t *testing.T) {
	a := &api.DocumentOption{Code: "a", Label: "А"}
	for _, f := range []*api.DocumentField{
		{Type: "unknown"}, {Type: "text", MaxLength: -1},
		{Type: "number", MaxLength: 1}, {Type: "text", Min: proto.Float64(2)}, {Type: "number", Min: proto.Float64(2), Max: proto.Float64(1)},
		{Type: "choice"}, {Type: "multi", Options: []*api.DocumentOption{a, a}}, {Type: "choice", Options: []*api.DocumentOption{nil}},
		{Type: "boolean", Options: []*api.DocumentOption{a}}, {Type: "boolean", Display: "underline"},
		{Type: "text", Display: "underline"}, {Type: "number", Display: "html"},
		{Type: "text", Hint: strings.Repeat("x", 501)}, {Type: "number", DefaultValue: structpb.NewBoolValue(false)},
		{Type: "date", Example: structpb.NewStringValue("2025-02-29")},
	} {
		f.Name, f.Label = "value", "Значение"
		if err := validateDocumentFields([]*api.DocumentField{f}); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("unexpected result for %v: %v", f, err)
		}
	}
	valid := &api.DocumentField{Name: "name", Label: "Имя", Type: "text"}
	for _, fields := range [][]*api.DocumentField{{nil}, {valid, valid}, {{Name: "1name", Label: "Имя", Type: "text"}}, {{Name: "name", Type: "text"}}} {
		if err := validateDocumentFields(fields); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("unexpected result for %v: %v", fields, err)
		}
	}
}

func TestDocumentValuesRejectInvalidInput(t *testing.T) {
	for _, tc := range []struct {
		kind  string
		value any
	}{
		{"text", true}, {"text", "две\nстроки"}, {"text", "абвг"}, {"multiline", "\x00"},
		{"boolean", "false"}, {"number", "1"}, {"number", math.NaN()}, {"number", 0}, {"number", 3},
		{"date", "2025-02-29"}, {"choice", "unknown"}, {"multi", "a"}, {"multi", []any{"a", "a"}}, {"multi", []any{1}},
	} {
		f := &api.DocumentField{Name: "value", Label: "Значение", Type: tc.kind}
		switch tc.kind {
		case "text":
			f.MaxLength = 3
		case "number":
			f.Min, f.Max = proto.Float64(1), proto.Float64(2)
		case "choice", "multi":
			f.Options = []*api.DocumentOption{{Code: "a", Label: "А"}, {Code: "b", Label: "Б"}}
		}
		values := documentInputs(t, map[string]any{"value": tc.value})
		if _, _, err := prepareDocumentValues([]*api.DocumentField{f}, values); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), f.Label) {
			t.Errorf("unexpected result for %v: %v", tc, err)
		}
	}
}
