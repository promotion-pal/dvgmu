package storage

import (
	"context"

	fileenum "fesmu/contract/file/enum"
)

func (s DocumentTemplates) CertificateTypes(ctx context.Context, serviceIDs []int64) ([]fileenum.FileGenerateType, error) {
	var kinds []fileenum.FileGenerateType
	err := s.DB.WithContext(ctx).Table("certificate_services").Where("service_id IN ?", serviceIDs).Pluck("type_id", &kinds).Error
	return kinds, err
}

func (s DocumentTemplates) CertificateServiceIDs(ctx context.Context) ([]int64, error) {
	var ids []int64
	err := s.DB.WithContext(ctx).Table("certificate_services").Order("service_id").Pluck("service_id", &ids).Error
	return ids, err
}

// BindCertificate runs inside PublishChecked. Never redirect an existing journal.
func (s DocumentTemplates) BindCertificate(ctx context.Context, id int64, kind int32, creating bool) (bool, error) {
	db := s.DB.WithContext(ctx)
	res := db.Exec(`INSERT INTO certificate_services(type_id,service_id)
 SELECT ?,id FROM services WHERE id=? AND (NOT active OR ?) AND applicant_role='student'
 AND NOT EXISTS (SELECT FROM tasks WHERE service_id=services.id)
 AND NOT EXISTS (SELECT FROM service_workflows WHERE service_id=services.id)
 ON CONFLICT DO NOTHING`, kind, id, creating)
	if res.Error != nil {
		return false, res.Error
	}
	if res.RowsAffected == 0 {
		var count int64
		err := db.Table("certificate_services").Where("service_id=? AND type_id=?", id, kind).Count(&count).Error
		return count == 1, err
	}
	// A freshly configured catalog may lack the journal's delivery statuses.
	err := db.Exec(`INSERT INTO statuses(code,name,terminal) VALUES
 ('certificate-ready','Справка готова к выдаче',false),
 ('certificate-done','Справка выдана',true),
 ('certificate-refused','В выдаче справки отказано',true)
 ON CONFLICT (code) DO NOTHING`).Error
	return err == nil, err
}
