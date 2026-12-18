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
		{Name: "student", Label: "Получатель", Type: "text", Required: true, Source: "mdm.full_name"},
		{Name: "copies", Label: "Копии", Type: "number", Required: true, Source: "manual", Min: proto.Float64(0)},
		{Name: "date", Label: "Дата", Type: "date", Source: "system.today"},
		{Name: "scholarship", Label: "Стипендия", Type: "boolean", Required: true, Source: "study.scholarship", Fallback: true, Display: "underline",
			Options: []*api.DocumentOption{{Code: "true", Label: "получает"}, {Code: "false", Label: "не получает"}}},
		{Name: "funding", Label: "Оплата", Type: "choice", Display: "underline", Options: funding, Source: "study.funding"},
		{Name: "documents", Label: "Документы", Type: "multi", Display: "underline", Source: "manual",
			Options: []*api.DocumentOption{{Code: "a", Label: "Справка"}, {Code: "b", Label: "Акт"}, {Code: "c", Label: "Приказ"}}},
		{Name: "body", Label: "Текст", Type: "multiline", MaxLength: 4, Source: "constant", DefaultValue: structpb.NewStringValue("Я\n<Б")},
		{Name: "stamp", Label: "Печать", Type: "boolean", Source: "manual", DefaultValue: structpb.NewBoolValue(false)},
		{Name: "name", Label: "Подпись", Type: "text", Source: "mdm.full_name"},
	}
	sources := []*api.DocumentSource{
		{Key: "mdm.full_name", Type: "text"}, {Key: "study.scholarship", Type: "boolean", AllowFallback: true},
		{Key: "system.today", Type: "date"}, {Key: "study.funding", Type: "choice", Options: funding},
	}
	if err := validateDocumentFields(fields, sources); err != nil {
		t.Fatal(err)
	}
	values := documentInputs(t, map[string]any{
		"mdm.full_name": "Иванов", "system.today": "2024-02-29", "study.scholarship": false, "study.funding": "budget",
	})
	manual := documentInputs(t, map[string]any{"copies": 0, "documents": []any{"c", "a"}})
	result, render, err := prepareDocumentValues(fields, values, manual)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Missing) != 0 || !slices.Equal(result.Editable, []string{"copies", "documents", "stamp"}) ||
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

func TestDocumentValuesMissingAndFallback(t *testing.T) {
	fields := []*api.DocumentField{
		{Name: "course", Type: "number", Source: "study.course", Required: true, Fallback: true},
		{Name: "note", Type: "text", Source: "manual", Required: true, DefaultValue: structpb.NewStringValue("Пример")},
		{Name: "choices", Type: "multi", Source: "form.choices", Display: "underline", Fallback: true, Options: []*api.DocumentOption{{Code: "a", Label: "А"}}},
		{Name: "name", Type: "text", Source: "mdm.full_name", Required: true},
	}
	values := documentInputs(t, map[string]any{"study.course": nil, "form.choices": []any{}, "mdm.full_name": "  "})
	result, render, err := prepareDocumentValues(fields, values, documentInputs(t, map[string]any{"note": nil}))
	if err != nil || !slices.Equal(result.Editable, []string{"course", "note", "choices"}) ||
		!slices.Equal(result.Missing, []string{"course", "note", "name"}) || len(result.Resolved.Fields) != 0 ||
		!slices.Equal(render[2].OptionCodes, []string{"a"}) || len(render[2].SelectedCodes) != 0 || render[2].Value != "" {
		t.Fatalf("unexpected missing values %v, %v, %v", result, render, err)
	}
	result, _, err = prepareDocumentValues(fields, nil, documentInputs(t, map[string]any{"course": 2}))
	if err != nil || !slices.Equal(result.Missing, []string{"name"}) || result.Resolved.AsMap()["course"] != float64(2) ||
		result.Resolved.AsMap()["note"] != "Пример" {
		t.Fatalf("unexpected fallback %v, %v", result, err)
	}
}

func TestDocumentValuesRejectOverrides(t *testing.T) {
	fields := []*api.DocumentField{
		{Name: "status", Type: "boolean", Source: "study.status", Fallback: true},
		{Name: "name", Type: "text", Source: "mdm.full_name"},
		{Name: "address", Type: "text", Source: "constant", DefaultValue: structpb.NewStringValue("Адрес")},
	}
	for _, tc := range []struct{ values, manual map[string]any }{
		{map[string]any{"study.status": false}, map[string]any{"status": true}},
		{map[string]any{"study.status": "ошибка"}, map[string]any{"status": true}},
		{map[string]any{"unknown": nil}, nil},
		{nil, map[string]any{"unknown": nil}},
		{nil, map[string]any{"name": "Иванов"}},
		{nil, map[string]any{"address": "Подмена"}},
	} {
		if _, _, err := prepareDocumentValues(fields, documentInputs(t, tc.values), documentInputs(t, tc.manual)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("unexpected result for %v: %v", tc, err)
		}
	}
}

func TestDocumentValuesRejectMalformedFields(t *testing.T) {
	sources := []*api.DocumentSource{{Key: "auto", Type: "text"}, {Key: "auto.choice", Type: "choice", Options: []*api.DocumentOption{{Code: "one"}}}}
	a := &api.DocumentOption{Code: "a", Label: "А"}
	for _, f := range []*api.DocumentField{
		{Source: "other", Type: "text"}, {Source: "auto", Type: "date"}, {Source: "auto", Type: "text", Fallback: true},
		{Source: "auto", Type: "text", DefaultValue: structpb.NewStringValue("Подмена")},
		{Source: "auto.choice", Type: "choice", Options: []*api.DocumentOption{a}},
		{Source: "constant", Type: "text"}, {Type: "unknown"}, {Type: "text", MaxLength: -1},
		{Type: "number", MaxLength: 1}, {Type: "text", Min: proto.Float64(2)}, {Type: "number", Min: proto.Float64(2), Max: proto.Float64(1)},
		{Type: "choice"}, {Type: "multi", Options: []*api.DocumentOption{a, a}}, {Type: "choice", Options: []*api.DocumentOption{nil}},
		{Type: "boolean", Options: []*api.DocumentOption{a}}, {Type: "boolean", Display: "underline"},
		{Type: "text", Display: "underline"}, {Type: "number", Display: "html"},
		{Type: "text", Hint: strings.Repeat("x", 501)}, {Type: "number", DefaultValue: structpb.NewBoolValue(false)},
		{Type: "date", Example: structpb.NewStringValue("2025-02-29")},
	} {
		f.Name, f.Label = "value", "Значение"
		if f.Source == "" {
			f.Source = "manual"
		}
		if err := validateDocumentFields([]*api.DocumentField{f}, sources); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("unexpected result for %v: %v", f, err)
		}
	}
	valid := &api.DocumentField{Name: "name", Label: "Имя", Type: "text", Source: "manual"}
	for _, fields := range [][]*api.DocumentField{{nil}, {valid, valid}, {{Name: "1name", Label: "Имя", Type: "text", Source: "manual"}}, {{Name: "name", Type: "text", Source: "manual"}}} {
		if err := validateDocumentFields(fields, nil); connect.CodeOf(err) != connect.CodeInvalidArgument {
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
		f := &api.DocumentField{Name: "value", Label: "Значение", Source: "manual", Type: tc.kind}
		switch tc.kind {
		case "text":
			f.MaxLength = 3
		case "number":
			f.Min, f.Max = proto.Float64(1), proto.Float64(2)
		case "choice", "multi":
			f.Options = []*api.DocumentOption{{Code: "a", Label: "А"}, {Code: "b", Label: "Б"}}
		}
		manual := documentInputs(t, map[string]any{"value": tc.value})
		if _, _, err := prepareDocumentValues([]*api.DocumentField{f}, nil, manual); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), f.Label) {
			t.Errorf("unexpected result for %v: %v", tc, err)
		}
	}
}
