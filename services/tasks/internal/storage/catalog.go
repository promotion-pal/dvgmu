package storage

import (
	"context"

	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type ServiceStorage struct {
	db *gorm.DB
}

func NewServiceStorage(db *gorm.DB) *ServiceStorage {
	return &ServiceStorage{db: db}
}

func (s *ServiceStorage) Create(ctx context.Context, service *models.Service) error {
	// The short CreateService request has no routing fields. Keep it a draft
	// even though GORM substitutes the column default (true) for false.
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(service).Error; err != nil {
			return err
		}
		return tx.Model(service).Update("active", false).Error
	})
}

const serviceColumns = `services.*, CASE WHEN services.certificate_journal THEN (
 SELECT v.id FROM service_document_templates b JOIN document_versions v ON v.template_id=b.template_id
 WHERE b.service_id=services.id AND b.published ORDER BY v.version DESC LIMIT 1
 ) END AS published_version_id`

func (s *ServiceStorage) Get(ctx context.Context, id int64) (models.Service, error) {
	var service models.Service
	err := visibleServices(ctx, s.db.WithContext(ctx), false).Select(serviceColumns).First(&service, id).Error
	return service, err
}

func (s *ServiceStorage) List(ctx context.Context, directionID *int64, afterID int64, limit int) ([]models.Service, error) {
	var services []models.Service
	query := visibleServices(ctx, s.db.WithContext(ctx), false).Select(serviceColumns).Where("id > ?", afterID)
	if directionID != nil {
		query = query.Where("direction_id = ?", *directionID)
	}
	err := query.
		Order("id ASC").Limit(limit).Find(&services).Error
	return services, err
}

func (s *ServiceStorage) Update(ctx context.Context, id int64, changes map[string]any) (models.Service, error) {
	var service models.Service
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if newDirection, ok := changes["direction_id"].(int64); ok {
			var current models.Service
			if err := tx.Select("id", "direction_id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&current, id).Error; err != nil {
				return err
			}
			if current.DirectionID != newDirection {
				routes, err := readServiceRoutes(tx, id)
				if err != nil {
					return err
				}
				if len(routes.Rules) > 0 {
					return ErrServiceRouteQueueUnavailable
				}
			}
		}
		if changes["active"] == true {
			var current models.Service
			if err := tx.Select("id", "active", "certificate_journal").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&current, id).Error; err != nil {
				return err
			}
			if !current.Active {
				if err := checkActivationRoute(tx, id, current.CertificateJournal); err != nil {
					return err
				}
			}
		}
		result := tx.Model(&service).Clauses(clause.Returning{}).Where("id = ?", id).Updates(changes)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
	return service, err
}

func (s *ServiceStorage) Delete(ctx context.Context, id int64) (models.Service, error) {
	var service models.Service
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Take(&service, id).Error; err != nil {
			return err
		}
		if service.CertificateJournal {
			return ErrJournalBinding
		}
		return tx.Delete(&service).Error
	})
	return service, err
}

func (s *ServiceStorage) ListRequestServices(ctx context.Context, roomID string, afterID int64, limit int) ([]models.Service, error) {
	var entries []models.Service
	query := s.db.WithContext(ctx).Table("services").
		Joins("JOIN directions ON directions.id = services.direction_id AND directions.active").
		Where("services.id > ? AND services.active", afterID)
	query = visibleServices(ctx, query, true)
	// Inspect only the current version. An older, removed room field must not
	// make a service appear in the room-specific catalog.
	const inlineRoom = `COALESCE((SELECT schema->'fields' FROM service_form_versions
        WHERE service_id=services.id ORDER BY version DESC LIMIT 1)
        @> '[{"type":"FORM_FIELD_TYPE_ROOM"}]'::jsonb, false)`
	if roomID == "" {
		query = query.Where("services.room_mode = ? OR "+inlineRoom, models.ServiceRoomNone)
	} else {
		query = query.Where(`services.room_mode = ? OR (services.room_mode = ? AND EXISTS (
            SELECT 1 FROM service_rooms WHERE service_id = services.id AND room_id = ?
        )) OR (services.room_mode = ? AND `+inlineRoom+")", models.ServiceRoomAny, models.ServiceRoomSelected, roomID, models.ServiceRoomNone)
	}
	err := query.Joins(`LEFT JOIN LATERAL (
 SELECT v.id, (v.snapshot->'autoPdfServiceIds') @> jsonb_build_array(services.id::text) AS auto_pdf
 FROM service_document_templates b JOIN document_versions v ON v.template_id=b.template_id
 WHERE b.service_id=services.id AND b.published ORDER BY v.version DESC LIMIT 1
 ) publication ON true`).
		Where("NOT services.certificate_journal OR publication.id IS NOT NULL").
		Select("services.*, publication.id AS published_version_id, COALESCE(publication.auto_pdf,false) AS pdf_available").
		Order("services.id ASC").Limit(limit).Find(&entries).Error
	return entries, err
}

// Filter before pagination. Registrars need the form to file on behalf of
// an eligible user, but the user's own role is checked again on submission.
func visibleServices(ctx context.Context, db *gorm.DB, requests bool) *gorm.DB {
	user := access.CurrentApplicant(ctx)
	if user.IsAdmin && !requests {
		return db
	}
	if user.ID == "" {
		return db.Where("services.applicant_role = 'all'")
	}
	return db.Where(`(services.applicant_role IN ? OR (NOT services.certificate_journal AND NOT services.confidential AND EXISTS (
 SELECT 1 FROM effective_direction_access grants WHERE grants.direction_id=services.direction_id
 AND grants.user_uuid=? AND grants.role='registrar')))`, user.ServiceRoles(), user.ID)
}
