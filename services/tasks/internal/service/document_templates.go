package service

import (
	"context"
	"errors"
	"slices"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/storage"
	fileenum "fesmu/contract/file/enum"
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

func validateStudyCertificateFields(fields []*api.DocumentField) error {
	for _, f := range fields {
		switch f.SourceKey {
		case "task.field":
			return invalidField(f, "источник «Поле заявки» недоступен для справок из журнала деканата")
		case "order.task_number":
			if needsRequiredTaskAnswer(f) {
				return invalidField(f, "при оформлении справки за студента номер заявки отсутствует, сделайте поле необязательным или задайте значение по умолчанию")
			}
		}
	}
	return nil
}

func validateEnrollmentFields(fields []*api.DocumentField) error {
	for _, order := range []struct{ name, kind string }{{"order_number", "text"}, {"order_date", "date"}} {
		if !slices.ContainsFunc(fields, func(f *api.DocumentField) bool {
			return f.Name == order.name && f.Type == order.kind && f.Required && !automatic(f) && f.DefaultValue == nil
		}) {
			return invalidDocument("для справки о зачислении требуется обязательное ручное поле " + order.name + " (" + order.kind + ") без значения по умолчанию")
		}
	}
	return nil
}

func (s DocumentTemplates) checkDelivery(ctx context.Context, m *api.DocumentTemplate, serviceIDs []int64) error {
	if kind := m.Draft.JournalType; kind != 0 {
		if err := validateJournalFields(kind, m.Draft); err != nil {
			return err
		}
		if len(m.Draft.AutoPdfServiceIds) > 0 {
			return invalidDocument("Зарегистрированную справку выдаёт сотрудник. Отключите автоматическую выдачу PDF.")
		}
		linked, err := s.CertificateTypes(ctx, serviceIDs)
		if err != nil {
			return err
		}
		for _, existing := range linked {
			if int32(existing) != kind {
				return invalidDocument("Вид справки уже закреплён за услугой.")
			}
		}
	}
	for id, kind := range m.Draft.CertificateTypes {
		if m.Draft.JournalType != 0 && m.Draft.JournalType != kind {
			return invalidDocument("Вид справки не совпадает с настройками услуги.")
		}
		if !slices.Contains(serviceIDs, id) || slices.Contains(m.Draft.AutoPdfServiceIds, id) || slices.Contains(m.Draft.PreparationServiceIds, id) {
			return invalidDocument("выберите для услуги один способ выдачи документа")
		}
		switch fileenum.FileGenerateType(kind) {
		case fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE, fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_APPLICATION_CERTIFICATE_ENROLLMENT:
		default:
			return invalidDocument("этот вид справки недоступен для заказа")
		}
		ok, err := s.BindCertificate(ctx, id, kind, false)
		if err != nil {
			return err
		}
		if !ok {
			return invalidDocument("Проверьте, что вид справки свободен, а услуга отключена, доступна только студентам и не содержит заявок или этапов обработки.")
		}
	}
	if len(serviceIDs) > 0 {
		kinds, err := s.CertificateTypes(ctx, serviceIDs)
		if err != nil {
			return err
		}
		if len(kinds) > 0 {
			if err := validateStudyCertificateFields(m.Draft.Fields); err != nil {
				return err
			}
		}
		if slices.Contains(kinds, fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_APPLICATION_CERTIFICATE_ENROLLMENT) {
			if err := validateEnrollmentFields(m.Draft.Fields); err != nil {
				return err
			}
		}
	}
	if len(m.Draft.AutoPdfServiceIds) > 0 {
		ids, err := s.CertificateServiceIDs(ctx)
		if err != nil {
			return err
		}
		for _, id := range m.Draft.AutoPdfServiceIds {
			if slices.Contains(ids, id) {
				return invalidDocument("автоматическая выдача PDF при завершении заявки недоступна для услуг выдачи справок")
			}
		}
	}
	return s.validateTaskPDF(ctx, m.Draft, serviceIDs)
}
