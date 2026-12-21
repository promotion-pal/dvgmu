package service

import (
	"context"
	"errors"
	"maps"
	"strings"

	fileenum "fesmu/contract/file/enum"
	files "fesmu/contract/file/service"
	mdm "fesmu/contract/mdm/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
)

func (s DocumentTemplates) Preview(ctx context.Context, req *api.PreviewDocumentRequest) (*api.DocumentResult, error) {
	if req.Draft == nil || !validDraftSize(req.Draft) {
		return nil, invalidDocument("проверьте размер шаблона")
	}
	values := &structpb.Struct{Fields: make(map[string]*structpb.Value)}
	for _, field := range req.Draft.Fields {
		if field.GetExample() != nil {
			values.Fields[field.Name] = field.Example
		}
	}
	maps.Copy(values.Fields, req.Values.GetFields())
	return fillDocument(ctx, req.Draft, values, req.PrepareOnly)
}

func (s DocumentTemplates) PublishedFields(ctx context.Context, versionID int64) ([]*api.DocumentField, error) {
	snapshot, err := s.PublishedSnapshot(ctx, versionID)
	if err != nil {
		return nil, err
	}
	for _, field := range snapshot.Fields {
		field.Example = nil
	}
	return snapshot.Fields, nil
}

func (s DocumentTemplates) GeneratePublished(ctx context.Context, versionID int64, values *structpb.Struct, prepareOnly bool) (*api.DocumentResult, error) {
	snapshot, err := s.PublishedSnapshot(ctx, versionID)
	if err != nil {
		return nil, err
	}
	return fillDocument(ctx, snapshot, values, prepareOnly)
}

func (s DocumentTemplates) GenerateCertificate(ctx context.Context, kind fileenum.FileGenerateType, serviceID, expectedVersion int64, profile *mdm.UserFull, manual *structpb.Struct, attributes map[string]string) ([]byte, error) {
	versionID, err := s.PublishedVersionForService(ctx, serviceID)
	if errors.Is(err, gorm.ErrRecordNotFound) && expectedVersion == 0 && len(manual.GetFields()) == 0 {
		return nil, nil
	}
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if err != nil || (expectedVersion != 0 && expectedVersion != versionID) {
		return nil, invalidDocument("шаблон изменился, откройте форму печати заново")
	}
	snapshot, err := s.PublishedSnapshot(ctx, versionID)
	if err != nil {
		return nil, err
	}
	// A binding may predate the enrollment publication checks.
	if kind == fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_APPLICATION_CERTIFICATE_ENROLLMENT {
		if err := validateEnrollmentFields(snapshot.Fields); err != nil {
			return nil, err
		}
	}
	values, err := s.studyValues(ctx, serviceID, snapshot.Fields, profile, manual, attributes)
	if err != nil {
		return nil, err
	}
	result, err := fillDocument(ctx, snapshot, values, false)
	if err != nil {
		return nil, err
	}
	return result.Content, nil
}

func fillDocument(ctx context.Context, draft *api.DocumentDraft, values *structpb.Struct, prepareOnly bool) (*api.DocumentResult, error) {
	if err := validateDocumentFields(draft.Fields); err != nil {
		return nil, err
	}
	result, render, err := prepareDocumentValues(draft.Fields, values)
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
