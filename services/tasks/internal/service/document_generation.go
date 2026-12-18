package service

import (
	"context"
	"strings"
	"time"

	files "fesmu/contract/file/service"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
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
	return fillDocument(ctx, req.Draft, fields, req.Values, req.Manual, req.PrepareOnly)
}

func publishedFields(snapshot *api.DocumentDraft, target *api.DocumentTarget) ([]*api.DocumentField, error) {
	b, err := bindingFor(snapshot, target)
	if err != nil {
		return nil, err
	}
	sources := b.Snapshot
	if len(snapshot.Scenarios) == 0 {
		sources = systemSources()
	}
	return scenarioFields(snapshot, b, sources)
}

func (s DocumentTemplates) PublishedFields(ctx context.Context, versionID int64, target *api.DocumentTarget) ([]*api.DocumentField, error) {
	snapshot, err := s.PublishedSnapshot(ctx, versionID)
	if err != nil {
		return nil, err
	}
	return publishedFields(snapshot, target)
}

func (s DocumentTemplates) GeneratePublished(ctx context.Context, versionID int64, target *api.DocumentTarget, values, manual *structpb.Struct, prepareOnly bool) (*api.DocumentResult, error) {
	snapshot, err := s.PublishedSnapshot(ctx, versionID)
	if err != nil {
		return nil, err
	}
	fields, err := publishedFields(snapshot, target)
	if err != nil {
		return nil, err
	}
	return fillDocument(ctx, snapshot, fields, values, manual, prepareOnly)
}

func fillDocument(ctx context.Context, draft *api.DocumentDraft, fields []*api.DocumentField, input, manual *structpb.Struct, prepareOnly bool) (*api.DocumentResult, error) {
	location, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		return nil, err
	}
	values, err := supplySystemValues(fields, input, time.Now().In(location))
	if err != nil {
		return nil, err
	}
	result, render, err := prepareDocumentValues(fields, values, manual)
	if err != nil {
		return nil, err
	}
	if prepareOnly {
		return result, nil
	}
	if len(result.Missing) > 0 {
		return nil, invalidDocument("заполните обязательные поля: " + strings.Join(result.Missing, ", "))
	}
	result.Content, err = renderDocument(ctx, &files.RenderDocumentRequest{Html: draft.Html, Css: draft.Css, Fields: render})
	if err != nil {
		return nil, err
	}
	return result, nil
}
