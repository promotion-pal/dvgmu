package service

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestFormChangeChecksPublishedTaskPDF(t *testing.T) {
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	tx := taskPDFTestDB(t)
	ctx := t.Context()
	forms := NewServiceFormService(storage.NewServiceFormStorage(tx))
	catalog := NewCatalogService(storage.NewServiceStorage(tx), nil)
	question := &entity.FormField{Code: "topic", Name: "Тема", Type: entity.FormFieldType_FORM_FIELD_TYPE_SHORT_TEXT, Required: proto.Bool(true)}
	schema := &entity.ServiceFormSchema{Fields: []*entity.FormField{question}}
	id, err := catalog.SaveConfiguration(ctx, models.Service{Code: "workshop", Name: "Практикум", DirectionID: 1, Active: false}, "", schema, nil, nil)
	must(err)
	templates := storage.DocumentTemplates{DB: tx}
	field := &api.DocumentField{Name: "subject", Label: "Тема", Type: "text", SourceKey: "task.field", TaskFields: map[string]string{fmt.Sprint(id): "topic"}, Required: true}
	draft := &api.DocumentDraft{Title: "Допуск", Html: "{{subject}}", Fields: []*api.DocumentField{field}, AutoPdfServiceIds: []int64{id}}
	m, err := templates.Save(ctx, &api.DocumentTemplate{Draft: draft, Services: &api.DocumentTemplateServices{ServiceIds: []int64{id}}})
	must(err)
	must(templates.Publish(ctx, m, "test"))
	m, err = templates.Get(ctx, m.Id)
	must(err)
	m.Draft.Fields[0].DefaultValue = structpb.NewStringValue("Общая тема")
	m, err = templates.Save(ctx, m)
	must(err)
	cfg, _, err := catalog.GetConfiguration(ctx, id)
	must(err)
	question.Code = "subject"
	if _, _, err := forms.Update(ctx, id, cfg.Form.Version, schema); !errors.Is(err, ErrInvalidServiceForm) || !strings.Contains(err.Error(), "topic") {
		t.Fatalf("renamed required PDF question despite active binding: %v", err)
	}
	question.Code = "topic"
	question.Required = proto.Bool(false)
	if _, err := catalog.SaveConfiguration(ctx, cfg.Entry, cfg.Version(), schema, nil, nil); !errors.Is(err, ErrInvalidServiceForm) || !strings.Contains(err.Error(), "topic") {
		t.Fatalf("made required PDF question optional: %v", err)
	}
	question.Required = proto.Bool(true)
	question.Name = "Тема практикума"
	_, err = catalog.SaveConfiguration(ctx, cfg.Entry, cfg.Version(), schema, nil, nil)
	must(err)
	must(templates.Publish(ctx, m, "test"))
	_, _, err = forms.Update(ctx, id, cfg.Form.Version+1, &entity.ServiceFormSchema{})
	must(err)
}
