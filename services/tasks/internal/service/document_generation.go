package service

import (
	"context"
	"strings"
	"time"

	files "fesmu/contract/file/service"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
)

func bindingFor(draft *api.DocumentDraft, target *api.DocumentTarget) (*api.ScenarioBinding, error) {
	if len(draft.Scenarios) == 0 && (target == nil || proto.Equal(target, &api.DocumentTarget{})) {
		return &api.ScenarioBinding{}, nil
	}
	for _, b := range draft.GetScenarios() {
		if target != nil && proto.Equal(b.GetTarget(), target) {
			return b, nil
		}
	}
	return nil, invalidDocument("выберите сценарий шаблона")
}

func (s DocumentTemplates) Preview(ctx context.Context, req *api.PreviewDocumentRequest) (*api.DocumentResult, error) {
	if req.Draft == nil || !validDraftSize(req.Draft) {
		return nil, invalidDocument("проверьте размер шаблона")
	}
	b, err := bindingFor(req.Draft, req.Target)
	if err != nil {
		return nil, err
	}
	sources, err := s.Sources(req.Target)
	if err != nil {
		return nil, err
	}
	fields, err := scenarioFields(req.Draft, b, sources)
	if err != nil {
		return nil, err
	}
	location, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		return nil, err
	}
	values, err := supplySystemValues(fields, req.Values, time.Now().In(location))
	if err != nil {
		return nil, err
	}
	result, render, err := prepareDocumentValues(fields, values, req.Manual)
	if err != nil {
		return nil, err
	}
	if req.PrepareOnly {
		return result, nil
	}
	if len(result.Missing) > 0 {
		return nil, invalidDocument("заполните обязательные поля: " + strings.Join(result.Missing, ", "))
	}
	result.Content, err = renderDocument(ctx, &files.RenderDocumentRequest{Html: req.Draft.Html, Css: req.Draft.Css, Fields: render})
	if err != nil {
		return nil, err
	}
	return result, nil
}
