package storage

import (
	"context"
	"errors"
	"time"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

var ErrTemplateConflict = errors.New("шаблон изменился, обновите карточку")

type DocumentTemplates struct{ DB *gorm.DB }

func (s DocumentTemplates) List(ctx context.Context) ([]*api.DocumentTemplate, error) {
	var rows []struct {
		CreatedAt                        time.Time
		ID, Revision, VersionID, Version int64
		Title                            string
	}
	err := s.DB.WithContext(ctx).Raw(`SELECT t.id,t.revision,t.draft->>'title' AS title,v.id AS version_id,v.version,v.created_at
        FROM document_templates t LEFT JOIN LATERAL (SELECT id,version,created_at FROM document_versions
        WHERE template_id=t.id ORDER BY version DESC LIMIT 1) v ON true ORDER BY title,t.id`).Scan(&rows).Error
	out := make([]*api.DocumentTemplate, 0, len(rows))
	for _, r := range rows {
		item := &api.DocumentTemplate{Id: r.ID, Revision: r.Revision, Draft: &api.DocumentDraft{Title: r.Title}}
		if r.VersionID != 0 {
			item.Versions = []*api.DocumentVersion{{Id: r.VersionID, Version: r.Version, CreatedAt: timestamppb.New(r.CreatedAt)}}
		}
		out = append(out, item)
	}
	return out, err
}

func (s DocumentTemplates) Get(ctx context.Context, id int64) (*api.DocumentTemplate, error) {
	var rows []struct {
		Revision, VersionID, Version int64
		Draft, Snapshot, CreatedBy   string
		CreatedAt                    time.Time
	}
	err := s.DB.WithContext(ctx).Raw(`SELECT t.revision,t.draft,v.id AS version_id,v.version,v.created_by,v.created_at,v.snapshot
        FROM document_templates t LEFT JOIN document_versions v ON v.template_id=t.id
        WHERE t.id=? ORDER BY v.version DESC`, id).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	item := &api.DocumentTemplate{Id: id, Revision: rows[0].Revision, Draft: &api.DocumentDraft{}}
	if err := protojson.Unmarshal([]byte(rows[0].Draft), item.Draft); err != nil {
		return nil, err
	}
	for _, r := range rows {
		if r.VersionID == 0 {
			continue
		}
		v := &api.DocumentVersion{Id: r.VersionID, Version: r.Version, CreatedBy: r.CreatedBy, CreatedAt: timestamppb.New(r.CreatedAt), Snapshot: &api.DocumentDraft{}}
		if err := protojson.Unmarshal([]byte(r.Snapshot), v.Snapshot); err != nil {
			return nil, err
		}
		item.Versions = append(item.Versions, v)
	}
	return item, nil
}

func (s DocumentTemplates) PublishedSnapshot(ctx context.Context, versionID int64) (*api.DocumentDraft, error) {
	var row struct{ Snapshot string }
	if err := s.DB.WithContext(ctx).Table("document_versions").Select("snapshot").Where("id = ?", versionID).Take(&row).Error; err != nil {
		return nil, err
	}
	snapshot := &api.DocumentDraft{}
	if err := protojson.Unmarshal([]byte(row.Snapshot), snapshot); err != nil {
		return nil, err
	}
	return snapshot, nil
}

func (s DocumentTemplates) Save(ctx context.Context, m *api.DocumentTemplate) (*api.DocumentTemplate, error) {
	raw, err := protojson.Marshal(m.Draft)
	if err != nil {
		return nil, err
	}
	db := s.DB.WithContext(ctx)
	id := m.Id
	if id == 0 {
		err = db.Raw("INSERT INTO document_templates(draft) VALUES (?::jsonb) RETURNING id", string(raw)).Scan(&id).Error
	} else {
		r := db.Exec("UPDATE document_templates SET draft=?::jsonb,revision=revision+1 WHERE id=? AND revision=?", string(raw), id, m.Revision)
		if r.Error == nil && r.RowsAffected == 0 {
			return nil, ErrTemplateConflict
		}
		err = r.Error
	}
	if err != nil {
		return nil, err
	}
	return s.Get(ctx, id)
}

func (s DocumentTemplates) Publish(ctx context.Context, m *api.DocumentTemplate, actor string) error {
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
		return tx.Exec(`INSERT INTO document_versions(template_id,version,snapshot,created_by)
            SELECT ?, COALESCE(MAX(version),0)+1, ?::jsonb, ?
            FROM document_versions WHERE template_id=?`, m.Id, string(snapshot), actor, m.Id).Error
	})
}
