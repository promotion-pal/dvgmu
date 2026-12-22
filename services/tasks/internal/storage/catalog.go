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
		Where("services.id > ? AND services.active", afterID).
		Where("NOT EXISTS (SELECT 1 FROM certificate_services WHERE service_id = services.id)")
	query = visibleServices(ctx, query, true)
	if roomID == "" {
		query = query.Where("services.room_mode = ?", models.ServiceRoomNone)
	} else {
		query = query.Where(`services.room_mode = ? OR (services.room_mode = ? AND EXISTS (
			SELECT 1 FROM service_rooms WHERE service_id = services.id AND room_id = ?
		))`, models.ServiceRoomAny, models.ServiceRoomSelected, roomID)
	}
	err := query.Select("services.*").Order("services.id ASC").Limit(limit).Find(&entries).Error
	return entries, err
}

// A certificate task must originate from a journal order, including for registrars.
func checkRequestService(db *gorm.DB, serviceID int64) error {
	var certificate bool
	if err := db.Raw("SELECT EXISTS (SELECT 1 FROM certificate_services WHERE service_id = ?)", serviceID).Scan(&certificate).Error; err != nil {
		return err
	}
	if certificate {
		return ErrCertificateOrderRequired
	}
	return nil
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
