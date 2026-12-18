package storage

import (
	"context"

	fileenum "fesmu/contract/file/enum"
)

func (s DocumentTemplates) HasStudyCertificateService(ctx context.Context, serviceIDs []int64) (bool, error) {
	var exists bool
	err := s.DB.WithContext(ctx).Raw(`SELECT EXISTS (
		SELECT 1 FROM certificate_services WHERE type_id = ? AND service_id IN ?
	)`, fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE, serviceIDs).Scan(&exists).Error
	return exists, err
}

func (s DocumentTemplates) CertificateServiceIDs(ctx context.Context) ([]int64, error) {
	var ids []int64
	err := s.DB.WithContext(ctx).Table("certificate_services").Order("service_id").Pluck("service_id", &ids).Error
	return ids, err
}
