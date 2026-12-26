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
	return s.db.WithContext(ctx).Create(service).Error
}

func (s *ServiceStorage) Get(ctx context.Context, id int64) (models.Service, error) {
	var service models.Service
	err := visibleServices(ctx, s.db.WithContext(ctx), false).First(&service, id).Error
	return service, err
}

func (s *ServiceStorage) List(ctx context.Context, directionID *int64, afterID int64, limit int) ([]models.Service, error) {
	var services []models.Service
	query := visibleServices(ctx, s.db.WithContext(ctx), false).Where("id > ?", afterID)
	if directionID != nil {
		query = query.Where("direction_id = ?", *directionID)
	}
	err := query.
		Order("id ASC").Limit(limit).Find(&services).Error
	return services, err
}

func (s *ServiceStorage) Update(ctx context.Context, id int64, changes map[string]any) (models.Service, error) {
	var service models.Service
	result := s.db.WithContext(ctx).Model(&service).Clauses(clause.Returning{}).
		Where("id = ?", id).Updates(changes)
	if result.Error != nil {
		return service, result.Error
	}
	if result.RowsAffected == 0 {
		return service, gorm.ErrRecordNotFound
	}
	return service, nil
}

func (s *ServiceStorage) Delete(ctx context.Context, id int64) (models.Service, error) {
	var service models.Service
	result := s.db.WithContext(ctx).Clauses(clause.Returning{}).Delete(&service, id)
	if result.Error != nil {
		return service, result.Error
	}
	if result.RowsAffected == 0 {
		return service, gorm.ErrRecordNotFound
	}
	return service, nil
}

func (s *ServiceStorage) ListRequestServices(ctx context.Context, roomID string, afterID int64, limit int) ([]models.Service, error) {
	var entries []models.Service
	query := s.db.WithContext(ctx).Table("services").
		Joins("JOIN directions ON directions.id = services.direction_id AND directions.active").
		Where("services.id > ? AND services.active", afterID)
	query = visibleServices(ctx, query, true)
	if roomID == "" {
		query = query.Where("services.room_mode = ?", models.ServiceRoomNone)
	} else {
		query = query.Where(`services.room_mode = ? OR (services.room_mode = ? AND EXISTS (
			SELECT 1 FROM service_rooms WHERE service_id = services.id AND room_id = ?
		))`, models.ServiceRoomAny, models.ServiceRoomSelected, roomID)
	}
	err := query.Select(`services.*, COALESCE((
 SELECT (v.snapshot->'autoPdfServiceIds') @> jsonb_build_array(services.id::text)
 FROM service_document_templates b JOIN document_versions v ON v.template_id=b.template_id
 WHERE b.service_id=services.id AND b.published ORDER BY v.version DESC LIMIT 1
 ),false) AS pdf_available`).Order("services.id ASC").Limit(limit).Find(&entries).Error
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
	return db.Where(`(services.applicant_role IN ? OR (NOT services.confidential AND EXISTS (
 SELECT 1 FROM effective_direction_access grants WHERE grants.direction_id=services.direction_id
 AND grants.user_uuid=? AND grants.role='registrar')))`, user.ServiceRoles(), user.ID)
}
