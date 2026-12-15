package storage

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"

	"dvgmu/api/internal/modules/campus/dormitory/domain/models"
	"dvgmu/api/internal/modules/campus/dormitory/utils"
)

type RegistrationStorage struct{ db *gorm.DB }

func NewRegistrationStorage(db *gorm.DB) *RegistrationStorage { return &RegistrationStorage{db: db} }

func (s *RegistrationStorage) Create(ctx context.Context, registration *models.Registration) error {
	if err := s.db.WithContext(ctx).Create(registration).Error; err != nil {
		return mapWriteError(err)
	}
	return nil
}

func (s *RegistrationStorage) ByID(ctx context.Context, id int64) (*models.Registration, error) {
	var registration models.Registration
	err := s.db.WithContext(ctx).First(&registration, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrRegistrationNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("fetch dormitory registration %d: %w", id, err)
	}
	return &registration, nil
}

func (s *RegistrationStorage) Fetch(ctx context.Context, userID *int64, startDate, endDate *time.Time) ([]models.Registration, error) {
	query := s.db.WithContext(ctx).Order("duty_date, id")
	if userID != nil {
		query = query.Where("user_id = ?", *userID)
	}
	if startDate != nil {
		query = query.Where("duty_date >= ?", startDate.UTC().Format("2006-01-02"))
	}
	if endDate != nil {
		query = query.Where("duty_date <= ?", endDate.UTC().Format("2006-01-02"))
	}
	var registrations []models.Registration
	if err := query.Find(&registrations).Error; err != nil {
		return nil, fmt.Errorf("fetch dormitory registrations: %w", err)
	}
	return registrations, nil
}

func (s *RegistrationStorage) FetchByUserIDs(ctx context.Context, userIDs []int64, startDate, endDate *time.Time) ([]models.Registration, error) {
	if len(userIDs) == 0 {
		return []models.Registration{}, nil
	}
	query := s.db.WithContext(ctx).Where("user_id IN ?", userIDs).Order("duty_date, id")
	if startDate != nil {
		query = query.Where("duty_date >= ?", startDate.UTC().Format("2006-01-02"))
	}
	if endDate != nil {
		query = query.Where("duty_date <= ?", endDate.UTC().Format("2006-01-02"))
	}
	var registrations []models.Registration
	if err := query.Find(&registrations).Error; err != nil {
		return nil, fmt.Errorf("fetch dormitory registrations by MDM user IDs: %w", err)
	}
	return registrations, nil
}

func (s *RegistrationStorage) UpdateDate(ctx context.Context, id int64, dutyDate time.Time) error {
	result := s.db.WithContext(ctx).Model(&models.Registration{}).Where("id = ?", id).Updates(map[string]any{
		"duty_date": dutyDate.UTC().Format("2006-01-02"), "updated_at": time.Now().UTC(),
	})
	if result.Error != nil {
		return mapWriteError(result.Error)
	}
	if result.RowsAffected == 0 {
		return utils.ErrRegistrationNotFound
	}
	return nil
}

func mapWriteError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		if pgErr.ConstraintName == "uq_dorm_reg_floor_date" {
			return utils.ErrDutySlotTaken
		}
	}
	return fmt.Errorf("persist dormitory registration: %w", err)
}
