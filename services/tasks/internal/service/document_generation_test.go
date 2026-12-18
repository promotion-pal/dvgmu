package service

import (
	"slices"
	"testing"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestExamplesOnlyApplyToPreview(t *testing.T) {
	draft := &api.DocumentDraft{Fields: []*api.DocumentField{
		{Name: "title", Label: "Заголовок", Type: "text", Example: structpb.NewStringValue("Пример"), DefaultValue: structpb.NewStringValue("По умолчанию"), Required: true},
		{Name: "count", Label: "Количество", Type: "number", Example: structpb.NewNumberValue(0), Required: true},
		{Name: "answer", Label: "Ответ", Type: "boolean", Example: structpb.NewBoolValue(false), DefaultValue: structpb.NewBoolValue(true)},
	}}
	s := DocumentTemplates{}
	ctx := t.Context()
	req := &api.PreviewDocumentRequest{Draft: draft, PrepareOnly: true}
	preview, err := s.Preview(ctx, req)
	if err != nil || len(preview.Missing) != 0 || preview.Resolved.AsMap()["title"] != "Пример" || preview.Resolved.AsMap()["count"] != float64(0) || preview.Resolved.AsMap()["answer"] != false {
		t.Fatalf("preview %v %v", preview, err)
	}
	req.Values = documentInputs(t, map[string]any{"title": nil, "count": 4, "answer": true})
	preview, err = s.Preview(ctx, req)
	if err != nil || !slices.Equal(preview.Missing, []string{"title"}) || preview.Resolved.AsMap()["count"] != float64(4) || preview.Resolved.AsMap()["answer"] != true {
		t.Fatalf("override %v %v", preview, err)
	}
	result, err := fillDocument(ctx, draft, nil, true)
	if err != nil || !slices.Equal(result.Missing, []string{"count"}) || result.Resolved.AsMap()["title"] != "По умолчанию" || result.Resolved.AsMap()["answer"] != true {
		t.Fatalf("example escaped preview %v %v", result, err)
	}
}
