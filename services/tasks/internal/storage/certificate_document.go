package storage

import (
	"context"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
)

type CertificateService struct {
	ServiceID   int64  `json:"serviceId,string"`
	ServiceName string `json:"serviceName"`
}

func (s DocumentTemplates) certificateServices(ctx context.Context) *gorm.DB {
	return s.DB.WithContext(ctx).Table("services s").
		Joins("JOIN directions d ON d.id=s.direction_id").
		Joins("JOIN service_document_templates b ON b.service_id=s.id AND b.published").
		Joins("JOIN document_versions v ON v.template_id=b.template_id").
		Where("s.certificate_journal AND s.applicant_role='student'")
}

func (s DocumentTemplates) PaperCertificates(ctx context.Context) ([]CertificateService, error) {
	out := []CertificateService{}
	err := s.certificateServices(ctx).Select("DISTINCT s.id AS service_id, s.name AS service_name").
		Where("s.active AND d.active AND s.paper").Order("service_name, service_id").Find(&out).Error
	return out, err
}

// New orders require an active service. Existing orders keep their publication
// even if the service has since been disabled or the template republished.
func (s DocumentTemplates) CertificateVersion(ctx context.Context, serviceID, versionID int64) (models.Service, error) {
	var entry models.Service
	q := s.certificateServices(ctx).
		Select("s.id,s.name,s.paper,s.electronic,s.direction_id,s.required_route,s.confidential,v.id AS published_version_id").
		Where("s.id=?", serviceID)
	if versionID == 0 {
		q = q.Where("s.active AND d.active").Order("v.version DESC")
	} else {
		q = q.Where("v.id=?", versionID)
	}
	err := q.Take(&entry).Error
	return entry, err
}

func (s DocumentTemplates) CheckCertificateRoute(ctx context.Context, entry models.Service, route string) error {
	return s.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := checkJournalSettings(tx, entry.ID); err != nil {
			return err
		}
		task := models.Task{CertificateRoute: route}
		_, err := routeNewTask(tx, &task, entry.ID, entry.DirectionID, entry.RequiredRoute || entry.Confidential)
		return err
	})
}
