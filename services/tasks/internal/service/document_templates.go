package service

import (
	"context"
	"errors"
	"slices"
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
	return len(d.Html) <= 128<<10 && len(d.Css) <= 32<<10 && len(d.Fields) <= 100 && proto.Size(d) <= 512<<10
}

func (s DocumentTemplates) Save(ctx context.Context, m *api.DocumentTemplate) (*api.DocumentTemplate, error) {
	if m.Id < 0 || m.Revision < 0 || (m.Id == 0) != (m.Revision == 0) || m.Draft == nil {
		return nil, invalidDocument("укажите шаблон и ревизию")
	}
	m.Draft.Title = strings.TrimSpace(m.Draft.Title)
	for _, field := range m.Draft.Fields {
		if field.GetSourceKey() == "registry.number" {
			field.MaxLength = 0
		}
	}
	if !validCatalogName(m.Draft.Title) || !validDraftSize(m.Draft) {
		return nil, invalidDocument("проверьте название и размер шаблона")
	}
	seen := make(map[int64]bool)
	for _, id := range m.GetServices().GetServiceIds() {
		if id <= 0 || seen[id] {
			return nil, invalidDocument("укажите услуги без повторов")
		}
		seen[id] = true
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
	if err := validateDocumentFields(m.Draft.Fields); err != nil {
		return nil, err
	}
	serviceIDs := m.GetServices().GetServiceIds()
	if err := s.validateSources(ctx, m.Draft.Fields, serviceIDs); err != nil {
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
	checkPDF := func(store storage.DocumentTemplates) error {
		return DocumentTemplates{store}.checkDelivery(ctx, m, serviceIDs)
	}
	if err := s.DocumentTemplates.PublishChecked(ctx, m, actor, checkPDF); err != nil {
		return nil, err
	}
	return s.Get(ctx, id)
}

func validateCertificateFields(fields []*api.DocumentField) error {
	for _, f := range fields {
		switch f.SourceKey {
		case "registry.date", "order.date", "system.date":
			if f.MaxLength > 0 && f.MaxLength < 10 {
				return invalidField(f, "для даты в формате ДД.ММ.ГГГГ нужно не менее 10 символов")
			}
		case "task.field":
			return invalidField(f, "источник «Поле заявки» недоступен для справок из журнала")
		case "order.task_number":
			if needsRequiredTaskAnswer(f) {
				return invalidField(f, "при оформлении справки за студента номер заявки отсутствует, сделайте поле необязательным или задайте значение по умолчанию")
			}
		}
	}
	return nil
}

func validateEnrollmentCertificateFields(fields []*api.DocumentField) error {
	required := []struct{ name, fieldType string }{{"order_number", "text"}, {"order_date", "date"}}
	for _, item := range required {
		found := false
		for _, field := range fields {
			if field.Name != item.name {
				continue
			}
			found = true
			if field.Type != item.fieldType || !field.Required {
				return invalidField(field, "поле "+item.name+" должно оставаться обязательным и иметь тип "+item.fieldType)
			}
			break
		}
		if !found {
			return invalidDocument("в шаблоне справки о зачислении отсутствует обязательное поле " + item.name)
		}
	}
	return nil
}

func (s DocumentTemplates) checkDelivery(ctx context.Context, m *api.DocumentTemplate, serviceIDs []int64) error {
	if len(serviceIDs) > 0 {
		ids, err := s.CertificateServiceIDs(ctx)
		if err != nil {
			return err
		}
		for _, id := range ids {
			if !slices.Contains(serviceIDs, id) {
				continue
			}
			if slices.Contains(m.Draft.AutoPdfServiceIds, id) || slices.Contains(m.Draft.PreparationServiceIds, id) {
				return invalidDocument("Зарегистрированную справку выдаёт сотрудник. Отключите автоматическую выдачу PDF.")
			}
			if err := validateCertificateFields(m.Draft.Fields); err != nil {
				return err
			}
			var legacyTypes []int
			if err := s.DB.WithContext(ctx).Table("legacy_certificate_services").Where("service_id = ?", id).Pluck("type_id", &legacyTypes).Error; err != nil {
				return err
			}
			if slices.Contains(legacyTypes, 7) {
				if err := validateEnrollmentCertificateFields(m.Draft.Fields); err != nil {
					return err
				}
			}
		}
	}
	return s.validateTaskPDF(ctx, m.Draft, serviceIDs)
}
