package storage

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"dvgmu/tasks/internal/domain/models"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrTemplateConflict     = errors.New("шаблон изменился, обновите карточку")
	ErrTemplateServiceTaken = errors.New("одна из выбранных услуг уже связана с другим шаблоном")
	ErrTemplateServiceGone  = errors.New("одна из выбранных услуг больше не существует")
)

type DocumentTemplates struct{ DB *gorm.DB }

type serviceDocumentTemplate struct {
	ServiceID  int64
	TemplateID int64
	Draft      bool
}

func (serviceDocumentTemplate) TableName() string { return "service_document_templates" }

const templateServiceIDs = "(SELECT COALESCE(json_agg(service_id ORDER BY service_id), '[]'::json)::text" +
	" FROM service_document_templates WHERE template_id=t.id AND draft) AS service_ids"

const templateServiceChanges = "EXISTS (SELECT 1 FROM service_document_templates" +
	" WHERE template_id=t.id AND draft <> published) AS has_unpublished_service_changes"

func readDocumentDraft(raw string, draft *api.DocumentDraft) error {
	return (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal([]byte(raw), draft)
}

func (s DocumentTemplates) Sources(ctx context.Context) ([]*api.DocumentMdmSource, error) {
	var sources []*api.DocumentMdmSource
	err := s.DB.WithContext(ctx).Table("document_sources").Order("category, label, key").Find(&sources).Error
	return sources, err
}

func (s DocumentTemplates) TaskForm(ctx context.Context, serviceID int64, version *int64) (*entity.ServiceFormSchema, error) {
	var form models.ServiceFormVersion
	var err error
	db := s.DB.WithContext(ctx)
	if version == nil {
		form, err = readServiceForm(db, serviceID)
	} else {
		err = db.Where("service_id = ? AND version = ?", serviceID, *version).Take(&form).Error
	}
	if err != nil {
		return nil, err
	}
	schema := new(entity.ServiceFormSchema)
	if err := protojson.Unmarshal([]byte(form.Schema), schema); err != nil {
		return nil, err
	}
	return schema, nil
}

func (s DocumentTemplates) OpenTaskForms(ctx context.Context, serviceID int64) ([]*entity.ServiceFormSchema, error) {
	var rawSchemas []string
	err := s.DB.WithContext(ctx).Raw(`
		SELECT DISTINCT COALESCE(f.schema, '{}'::jsonb)::text
		FROM tasks t
		LEFT JOIN service_form_versions f ON f.service_id = t.service_id AND f.version = t.form_version
		LEFT JOIN statuses st ON st.id = t.status_id
		WHERE t.service_id = ? AND (st.terminal IS NOT TRUE OR t.dispute_due_at > CURRENT_TIMESTAMP)`, serviceID).Scan(&rawSchemas).Error
	if err != nil {
		return nil, err
	}
	schemas := make([]*entity.ServiceFormSchema, 0, len(rawSchemas))
	for _, raw := range rawSchemas {
		schema := new(entity.ServiceFormSchema)
		if err := protojson.Unmarshal([]byte(raw), schema); err != nil {
			return nil, err
		}
		schemas = append(schemas, schema)
	}
	return schemas, nil
}

func (s DocumentTemplates) ServiceValues(ctx context.Context, serviceID int64) (map[string]string, error) {
	var row struct {
		Name, Code, Description, Direction, DirectionCode string
	}
	err := s.DB.WithContext(ctx).Table("services s").
		Select("s.name, s.code, s.description, d.name AS direction, d.code AS direction_code").
		Joins("JOIN directions d ON d.id = s.direction_id").
		Where("s.id = ?", serviceID).Take(&row).Error
	if err != nil {
		return nil, err
	}
	return map[string]string{
		"service.name": row.Name, "service.code": row.Code, "service.description": row.Description,
		"service.direction": row.Direction, "service.direction_code": row.DirectionCode,
	}, nil
}

func (s DocumentTemplates) List(ctx context.Context) ([]*api.DocumentTemplate, error) {
	var rows []struct {
		CreatedAt                         time.Time
		ID, Revision, VersionID, Version  int64
		Title, ServiceIDs, PublishedTitle string
		HasUnpublishedServiceChanges      bool
	}
	err := s.DB.WithContext(ctx).Raw(`SELECT t.id,t.revision,t.draft->>'title' AS title,v.id AS version_id,v.version,v.created_at,
 v.snapshot->>'title' AS published_title,` +
		templateServiceIDs + "," + templateServiceChanges + `
        FROM document_templates t LEFT JOIN LATERAL (SELECT id,version,created_at,snapshot FROM document_versions
        WHERE template_id=t.id ORDER BY version DESC LIMIT 1) v ON true ORDER BY title,t.id`).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make([]*api.DocumentTemplate, 0, len(rows))
	for _, r := range rows {
		item := &api.DocumentTemplate{
			Id: r.ID, Revision: r.Revision, Draft: &api.DocumentDraft{Title: r.Title},
			HasUnpublishedServiceChanges: r.HasUnpublishedServiceChanges,
		}
		item.Services = &api.DocumentTemplateServices{}
		if err := json.Unmarshal([]byte(r.ServiceIDs), &item.Services.ServiceIds); err != nil {
			return nil, err
		}
		if r.VersionID != 0 {
			item.PublishedTitle = r.PublishedTitle
			item.PublishedVersionId = r.VersionID
			item.Versions = []*api.DocumentVersion{{Id: r.VersionID, Version: r.Version, CreatedAt: timestamppb.New(r.CreatedAt)}}
		}
		out = append(out, item)
	}
	return out, nil
}

func (s DocumentTemplates) Get(ctx context.Context, id int64) (*api.DocumentTemplate, error) {
	var rows []struct {
		Revision, VersionID, Version           int64
		Draft, Snapshot, CreatedBy, ServiceIDs string
		CreatedAt                              time.Time
		HasUnpublishedServiceChanges           bool
	}
	err := s.DB.WithContext(ctx).Raw(`SELECT t.revision,t.draft,v.id AS version_id,v.version,v.created_by,v.created_at,v.snapshot,`+
		templateServiceIDs+","+templateServiceChanges+`
        FROM document_templates t LEFT JOIN document_versions v ON v.template_id=t.id
        WHERE t.id=? ORDER BY v.version DESC`, id).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	item := &api.DocumentTemplate{
		Id: id, Revision: rows[0].Revision, Draft: &api.DocumentDraft{}, Services: &api.DocumentTemplateServices{},
		HasUnpublishedServiceChanges: rows[0].HasUnpublishedServiceChanges,
	}
	if err := json.Unmarshal([]byte(rows[0].ServiceIDs), &item.Services.ServiceIds); err != nil {
		return nil, err
	}
	if err := readDocumentDraft(rows[0].Draft, item.Draft); err != nil {
		return nil, err
	}
	for _, r := range rows {
		if r.VersionID == 0 {
			continue
		}
		v := &api.DocumentVersion{Id: r.VersionID, Version: r.Version, CreatedBy: r.CreatedBy, CreatedAt: timestamppb.New(r.CreatedAt), Snapshot: &api.DocumentDraft{}}
		if err := readDocumentDraft(r.Snapshot, v.Snapshot); err != nil {
			return nil, err
		}
		item.Versions = append(item.Versions, v)
	}
	if len(item.Versions) > 0 {
		item.PublishedTitle = item.Versions[0].Snapshot.Title
		item.PublishedVersionId = item.Versions[0].Id
	}
	return item, nil
}

func (s DocumentTemplates) PublishedSnapshot(ctx context.Context, versionID int64) (*api.DocumentDraft, error) {
	var row struct{ Snapshot string }
	if err := s.DB.WithContext(ctx).Table("document_versions").Select("snapshot").Where("id = ?", versionID).Take(&row).Error; err != nil {
		return nil, err
	}
	snapshot := &api.DocumentDraft{}
	if err := readDocumentDraft(row.Snapshot, snapshot); err != nil {
		return nil, err
	}
	return snapshot, nil
}

func (s DocumentTemplates) PublishedVersionForService(ctx context.Context, serviceID int64) (int64, error) {
	var version struct{ ID int64 }
	err := s.DB.WithContext(ctx).Table("service_document_templates b").
		Select("v.id").Joins("JOIN document_versions v ON v.template_id = b.template_id").
		Where("b.service_id = ? AND b.published", serviceID).Order("v.version DESC").Take(&version).Error
	return version.ID, err
}

func (s DocumentTemplates) Save(ctx context.Context, m *api.DocumentTemplate) (*api.DocumentTemplate, error) {
	raw, err := protojson.Marshal(m.Draft)
	if err != nil {
		return nil, err
	}
	id := m.Id
	err = s.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if id == 0 {
			if err := tx.Raw("INSERT INTO document_templates(draft) VALUES (?::jsonb) RETURNING id", string(raw)).Scan(&id).Error; err != nil {
				return err
			}
		} else {
			result := tx.Exec("UPDATE document_templates SET draft=?::jsonb,revision=revision+1 WHERE id=? AND revision=?", string(raw), id, m.Revision)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return ErrTemplateConflict
			}
		}
		if m.Services == nil {
			return nil
		}
		return saveTemplateServices(tx, id, m.Services.ServiceIds)
	})
	if err != nil {
		return nil, err
	}
	return s.Get(ctx, id)
}

func saveTemplateServices(tx *gorm.DB, templateID int64, serviceIDs []int64) error {
	var current []serviceDocumentTemplate
	if err := tx.Where("template_id = ?", templateID).Find(&current).Error; err != nil {
		return err
	}
	assigned := make(map[int64]bool, len(current))
	for _, link := range current {
		assigned[link.ServiceID] = true
	}
	var added []serviceDocumentTemplate
	for _, id := range slices.Sorted(slices.Values(serviceIDs)) {
		if !assigned[id] {
			added = append(added, serviceDocumentTemplate{ServiceID: id, TemplateID: templateID, Draft: true})
		}
	}
	if len(added) > 0 {
		result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&added)
		if errors.Is(result.Error, gorm.ErrForeignKeyViolated) {
			return ErrTemplateServiceGone
		}
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != int64(len(added)) {
			return ErrTemplateServiceTaken
		}
	}
	links := tx.Model(&serviceDocumentTemplate{}).Where("template_id = ?", templateID).Session(&gorm.Session{})
	if len(serviceIDs) > 0 {
		if err := links.Where("NOT draft AND service_id IN ?", serviceIDs).Update("draft", true).Error; err != nil {
			return err
		}
		links = links.Where("service_id NOT IN ?", serviceIDs).Session(&gorm.Session{})
	}
	if err := links.Where("NOT published").Delete(&serviceDocumentTemplate{}).Error; err != nil {
		return err
	}
	if err := links.Where("draft").Update("draft", false).Error; err != nil {
		return err
	}
	var unlinked bool
	if err := tx.Raw(`SELECT EXISTS (SELECT FROM service_document_templates b
 JOIN services s ON s.id=b.service_id WHERE b.template_id=? AND s.certificate_journal AND NOT b.draft)`, templateID).Scan(&unlinked).Error; err != nil {
		return err
	}
	if unlinked {
		return ErrJournalBinding
	}
	return nil
}

func (s DocumentTemplates) Publish(ctx context.Context, m *api.DocumentTemplate, actor string) error {
	return s.PublishChecked(ctx, m, actor, nil)
}

func (s DocumentTemplates) PublishChecked(ctx context.Context, m *api.DocumentTemplate, actor string, check func(DocumentTemplates) error) error {
	snapshot, err := protojson.Marshal(m.Draft)
	if err != nil {
		return err
	}
	return s.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		r := tx.Exec("UPDATE document_templates SET revision=revision+1 WHERE id=? AND revision=?", m.Id, m.Revision)
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected == 0 {
			return ErrTemplateConflict
		}
		if check != nil {
			if ids := m.GetServices().GetServiceIds(); len(ids) > 0 {
				if err := tx.Exec("SELECT id FROM services WHERE id IN ? ORDER BY id FOR SHARE", ids).Error; err != nil {
					return err
				}
			}
			if err := check(DocumentTemplates{DB: tx}); err != nil {
				return err
			}
		}
		if err := tx.Exec(`INSERT INTO document_versions(template_id,version,snapshot,created_by)
            SELECT ?, COALESCE(MAX(version),0)+1, ?::jsonb, ?
            FROM document_versions WHERE template_id=?`, m.Id, string(snapshot), actor, m.Id).Error; err != nil {
			return err
		}
		if err := tx.Where("template_id = ? AND NOT draft", m.Id).Delete(&serviceDocumentTemplate{}).Error; err != nil {
			return err
		}
		return tx.Model(&serviceDocumentTemplate{}).Where("template_id = ? AND NOT published", m.Id).
			Update("published", true).Error
	})
}

// InitialPDFTemplate is the draft revision selected in the service wizard.
type InitialPDFTemplate struct {
	ID, Revision       int64
	PublishedVersionID int64
	CheckCertificate   func(DocumentTemplates, int64, *api.DocumentDraft) error `gorm:"-"`
}

func (t InitialPDFTemplate) linkDraft(tx *gorm.DB, serviceID int64) error {
	// Protobuf JSON encodes int64 IDs as strings. Leave other bindings and
	// published snapshots untouched, including any pending removals.
	result := tx.Exec(`UPDATE document_templates SET revision=revision+1,
		draft=jsonb_set(draft,'{autoPdfServiceIds}',
			COALESCE(draft->'autoPdfServiceIds','[]'::jsonb) || jsonb_build_array(?::bigint::text))
		WHERE id=? AND revision=?`, serviceID, t.ID, t.Revision)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrTemplateConflict
	}
	return tx.Create(&serviceDocumentTemplate{ServiceID: serviceID, TemplateID: t.ID, Draft: true}).Error
}

// Attach only the reviewed publication. Keep the draft and other services' bindings private.
func (t InitialPDFTemplate) linkPublishedCertificate(tx *gorm.DB, id int64) error {
	if t.CheckCertificate == nil {
		return ErrJournalUnavailable
	}
	res := tx.Exec(`UPDATE document_templates SET revision=revision+1,
 draft=draft || jsonb_build_object(
 'autoPdfServiceIds',COALESCE(draft->'autoPdfServiceIds','[]'::jsonb) - ?::bigint::text,
 'preparationServiceIds',COALESCE(draft->'preparationServiceIds','[]'::jsonb) - ?::bigint::text)
 WHERE id=? AND revision=?`, id, id, t.ID, t.Revision)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrTemplateConflict
	}
	var version struct {
		ID       int64
		Snapshot string
	}
	if err := tx.Table("document_versions").Select("id", "snapshot").Where("template_id=?", t.ID).Order("version DESC").Limit(1).Scan(&version).Error; err != nil {
		return err
	}
	if version.ID == 0 || version.ID != t.PublishedVersionID {
		return ErrTemplateConflict
	}
	snapshot := &api.DocumentDraft{}
	if err := readDocumentDraft(version.Snapshot, snapshot); err != nil {
		return err
	}
	if slices.Contains(snapshot.AutoPdfServiceIds, id) || slices.Contains(snapshot.PreparationServiceIds, id) {
		return ErrJournalUnavailable
	}
	if err := t.CheckCertificate(DocumentTemplates{DB: tx}, id, snapshot); err != nil {
		return err
	}
	res = tx.Exec(`INSERT INTO service_document_templates(service_id,template_id,draft,published) VALUES(?,?,true,true)
 ON CONFLICT(service_id) DO UPDATE SET published=true WHERE service_document_templates.template_id=excluded.template_id AND service_document_templates.draft`, id, t.ID)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrTemplateServiceTaken
	}
	return nil
}
