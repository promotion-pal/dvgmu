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
