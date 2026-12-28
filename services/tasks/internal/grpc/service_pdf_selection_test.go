package grpc

import (
	"errors"
	"slices"
	"testing"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

func TestServicePDFSelection(t *testing.T) {
	db := taskAccessDB(t)
	ctx := t.Context()
	dir := models.Direction{Code: "test", Name: "Тест"}
	if err := db.Create(&dir).Error; err != nil {
		t.Fatal(err)
	}
	templates := storage.DocumentTemplates{DB: db}
	doc, err := templates.Save(ctx, &api.DocumentTemplate{Draft: &api.DocumentDraft{Title: "Тест", Html: "<p>Тест</p>"}})
	if err != nil {
		t.Fatal(err)
	}
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	selection := &storage.InitialPDFTemplate{ID: doc.Id, Revision: doc.Revision}
	create := func(code string, active bool) (int64, error) {
		return catalog.SaveWithProcessing(ctx, models.Service{DirectionID: dir.ID, Code: code, Name: code, Active: active}, "", &entity.ServiceFormSchema{}, nil, nil, nil, nil, selection)
	}
	if _, err = create("active", true); !errors.Is(err, service.ErrInvalidServiceSettings) {
		t.Fatal(err)
	}
	first, err := create("first", false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = create("second", false); !errors.Is(err, storage.ErrTemplateConflict) {
		t.Fatal(err)
	}
	selection.Revision++
	second, err := create("second", false)
	if err != nil {
		t.Fatal(err)
	}
	current, err := templates.Get(ctx, doc.Id)
	if err != nil {
		t.Fatal(err)
	}
	want := []int64{first, second}
	if !slices.Equal(current.Services.ServiceIds, want) || !slices.Equal(current.Draft.AutoPdfServiceIds, want) || len(current.Versions) != 0 {
		t.Fatal(current)
	}
	if _, err = templates.PublishedVersionForService(ctx, first); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal(err)
	}
}

func TestWizardPublishedCertificate(t *testing.T) {
	t.Run("create and enable", func(t *testing.T) { checkPublishedCertificate(t, false) })
	t.Run("connect existing draft", func(t *testing.T) { checkPublishedCertificate(t, true) })
}

func checkPublishedCertificate(t *testing.T, existing bool) {
	db := taskAccessDB(t)
	ctx := t.Context()
	dir := models.Direction{Code: "student", Name: "Студенты"}
	if err := db.Create(&dir).Error; err != nil {
		t.Fatal(err)
	}
	templates := storage.DocumentTemplates{DB: db}
	doc, err := templates.Save(ctx, &api.DocumentTemplate{Draft: &api.DocumentDraft{Title: "Публикация", Html: "<p>PDF</p>"}})
	if err != nil {
		t.Fatal(err)
	}
	if err = templates.Publish(ctx, doc, "test"); err != nil {
		t.Fatal(err)
	}
	doc, err = templates.Get(ctx, doc.Id)
	if err != nil {
		t.Fatal(err)
	}
	items, err := templates.List(ctx)
	if err != nil || !slices.ContainsFunc(items, func(item *api.DocumentTemplate) bool {
		return item.Id == doc.Id && item.PublishedVersionId == doc.Versions[0].Id && item.PublishedTitle == "Публикация"
	}) {
		t.Fatal(items, err)
	}
	doc.Draft.Title = "Не публиковать"
	doc, err = templates.Save(ctx, doc)
	if err != nil {
		t.Fatal(err)
	}
	catalog := service.NewCatalogService(storage.NewServiceStorage(db), nil)
	choice := &storage.InitialPDFTemplate{ID: doc.Id, Revision: doc.Revision, PublishedVersionID: doc.Versions[0].Id}
	if err = db.Create(&models.Queue{Code: "dean", Name: "Деканат", DirectionID: &dir.ID}).Error; err != nil {
		t.Fatal(err)
	}
	routes := []models.ServiceRouteRule{{QueueID: "dean", Active: true}}
	status := models.Status{Code: "student-order", Name: "Принято"}
	if err := db.Create(&status).Error; err != nil {
		t.Fatal(err)
	}
	priority := models.Priority{Code: "student-order", Name: "Обычный"}
	if err := db.Create(&priority).Error; err != nil {
		t.Fatal(err)
	}
	settings := &models.ServiceSettings{InitialStatusID: status.ID, DefaultPriorityID: priority.ID}
	entry := models.Service{Active: true, DirectionID: dir.ID, Code: "study", Name: "Обучение", ApplicantRole: "student"}
	form := &entity.ServiceFormSchema{}
	version := ""
	if existing {
		entry.Active = false
		draft := &storage.InitialPDFTemplate{ID: choice.ID, Revision: choice.Revision}
		id, err := catalog.SaveWithProcessing(ctx, entry, "", form, settings, routes, nil, nil, draft)
		if err != nil {
			t.Fatal(err)
		}
		entry.ID = id
		config, _, err := catalog.GetConfiguration(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		version = config.Version()
		choice.Revision++
	}
	entry.CertificateJournal, entry.Electronic = true, true
	id, err := catalog.SaveWithProcessing(ctx, entry, version, form, settings, routes, nil, nil, choice)
	if err != nil {
		t.Fatal(err)
	}
	cfg, _, err := catalog.GetConfiguration(ctx, id)
	if err != nil || cfg.PublishedCertificate == nil || cfg.PublishedCertificate.PublishedVersionID != choice.PublishedVersionID || !cfg.Entry.CertificateJournal || !cfg.Entry.Electronic || cfg.Entry.Paper {
		t.Fatal(cfg.PublishedCertificate, err)
	}
	got, err := templates.PublishedVersionForService(ctx, id)
	if err != nil || got != choice.PublishedVersionID {
		t.Fatal(got, err)
	}
	current, err := templates.Get(ctx, doc.Id)
	if err != nil || len(current.Draft.AutoPdfServiceIds) != 0 || current.Draft.Title != "Не публиковать" || len(current.Versions) != 1 || !slices.Equal(current.Services.ServiceIds, []int64{id}) {
		t.Fatal(current, err)
	}
	entry.ID, entry.Code, entry.Active = 0, "another", true
	entry.Paper, entry.Electronic = true, false
	if _, err = catalog.SaveWithProcessing(ctx, entry, "", form, settings, routes, nil, nil, choice); !errors.Is(err, storage.ErrTemplateConflict) {
		t.Fatalf("stale revision accepted: %v", err)
	}
	choice.Revision = current.Revision
	choice.PublishedVersionID++
	if _, err = catalog.SaveWithProcessing(ctx, entry, "", form, settings, routes, nil, nil, choice); !errors.Is(err, storage.ErrTemplateConflict) {
		t.Fatalf("stale publication accepted: %v", err)
	}
	var count int64
	if err = db.Table("services").Where("code=?", entry.Code).Count(&count).Error; err != nil || count != 0 {
		t.Fatal(count, err)
	}
	choice.PublishedVersionID--
	second, err := catalog.SaveWithProcessing(ctx, entry, "", form, settings, routes, nil, nil, choice)
	if err != nil {
		t.Fatal(err)
	}
	current, err = templates.Get(ctx, doc.Id)
	if err != nil || !slices.Equal(current.Services.ServiceIds, []int64{id, second}) || current.PublishedVersionId != choice.PublishedVersionID || current.Draft.Title != "Не публиковать" {
		t.Fatal(current, err)
	}
	changed := cfg.Entry
	changed.Paper = true
	if _, err = catalog.SaveConfiguration(ctx, changed, cfg.Version(), form, nil, routes); err != nil {
		t.Fatal(err)
	}
	if _, err = catalog.SaveConfiguration(ctx, cfg.Entry, cfg.Version(), form, nil, routes); !errors.Is(err, storage.ErrServiceConfigurationVersionConflict) {
		t.Fatalf("stale delivery choice overwrote settings: %v", err)
	}
	newCfg, _, err := catalog.GetConfiguration(ctx, id)
	if err != nil || !newCfg.Entry.Paper || !newCfg.Entry.Electronic {
		t.Fatal(newCfg.Entry, err)
	}
	changed.CertificateJournal, changed.Paper, changed.Electronic = false, false, false
	if _, err = catalog.SaveConfiguration(ctx, changed, newCfg.Version(), form, nil, routes); !errors.Is(err, storage.ErrJournalBinding) {
		t.Fatalf("removed registration: %v", err)
	}
}
