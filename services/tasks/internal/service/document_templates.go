package service

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/storage"
	files "fesmu/contract/file/service"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
)

type DocumentTemplates struct{ storage.DocumentTemplates }

func invalidDocument(msg string) error {
	return connect.NewError(connect.CodeInvalidArgument, errors.New(msg))
}

func validDraftSize(d *api.DocumentDraft) bool {
	return len(d.Html) <= 128<<10 && len(d.Css) <= 32<<10 && len(d.Fields) <= 100 && len(d.Scenarios) <= 100 && proto.Size(d) <= 512<<10
}

func (s DocumentTemplates) Save(ctx context.Context, m *api.DocumentTemplate) (*api.DocumentTemplate, error) {
	if m.Id < 0 || m.Revision < 0 || (m.Id == 0) != (m.Revision == 0) || m.Draft == nil {
		return nil, invalidDocument("укажите шаблон и ревизию")
	}
	m.Draft.Title = strings.TrimSpace(m.Draft.Title)
	if !validCatalogName(m.Draft.Title) || !validDraftSize(m.Draft) {
		return nil, invalidDocument("проверьте название и размер шаблона")
	}
	for _, b := range m.Draft.Scenarios {
		if b.GetTarget() == nil {
			return nil, invalidDocument("укажите сценарий")
		}
		b.Snapshot = nil
	}
	return s.DocumentTemplates.Save(ctx, m)
}

func (s DocumentTemplates) Publish(ctx context.Context, id, revision int64, actor string) (*api.DocumentTemplate, error) {
	m, err := s.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	if m.Revision != revision {
		return nil, storage.ErrTemplateConflict
	}
	if err := freezeScenarios(m.Draft); err != nil {
		return nil, err
	}
	check := &files.RenderDocumentRequest{Html: m.Draft.Html, Css: m.Draft.Css, ValidateOnly: true}
	for _, f := range m.Draft.Fields {
		item, err := formatDocumentValue(f, nil)
		if err != nil {
			return nil, err
		}
		check.Fields = append(check.Fields, item)
	}
	if _, err := renderDocument(ctx, check); err != nil {
		return nil, err
	}
	if err := s.DocumentTemplates.Publish(ctx, m, actor); err != nil {
		return nil, err
	}
	return s.Get(ctx, id)
}
