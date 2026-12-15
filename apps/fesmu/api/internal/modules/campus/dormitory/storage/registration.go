package storage

import (
	"context"
	"database/sql"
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
	return s.writeDuty(ctx, registration, registration.DutyDate, func(tx *gorm.DB) error {
		return tx.Create(registration).Error
	})
}

func (s *RegistrationStorage) writeDuty(ctx context.Context, duty *models.Registration, target time.Time, write func(*gorm.DB) error) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		previous := duty.Building
		var historical bool
		if duty.ID != 0 {
			err := tx.Raw("SELECT greatest(duty_date, ?::date) < (now() AT TIME ZONE 'Asia/Vladivostok')::date FROM dormitory_registrations WHERE id = ? AND duty_date = ?",
				target.UTC().Format(time.DateOnly), duty.ID, duty.DutyDate.Format(time.DateOnly)).Row().Scan(&historical)
			if errors.Is(err, sql.ErrNoRows) {
				return utils.ErrRegistrationNotFound
			}
			if err != nil {
				return err
			}
		}
		if historical {
			if duty.Room == 0 {
				return utils.ErrDutyRoomUnknown
			}
		} else {
			err := tx.Raw("SELECT building, room::integer FROM campus_residences WHERE user_id = ? FOR SHARE", duty.UserID).Row().Scan(&duty.Building, &duty.Room)
			if errors.Is(err, sql.ErrNoRows) {
				return utils.ErrStudentNotFound
			}
			if err != nil {
				return err
			}
			duty.Floor = duty.Room / 100
		}
		if err := checkDutyEnabled(tx, previous, duty.Building); err != nil {
			return err
		}
		return mapWriteError(write(tx))
	})
}

func checkDutyEnabled(tx *gorm.DB, previous, building int32) error {
	if previous != 2 && building != 2 {
		return nil
	}
	var enabled bool
	if err := tx.Raw("SELECT enabled FROM campus_duty_settings WHERE building = 2 FOR SHARE").Row().Scan(&enabled); err != nil {
		return err
	}
	if !enabled {
		return utils.ErrDutyDisabled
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

func (s *RegistrationStorage) UpdateDate(ctx context.Context, duty *models.Registration, dutyDate time.Time) error {
	previous := duty.DutyDate.Format(time.DateOnly)
	target := dutyDate.UTC().Format(time.DateOnly)
	if previous == target {
		return nil
	}
	return s.writeDuty(ctx, duty, dutyDate, func(tx *gorm.DB) error {
		result := tx.Model(&models.Registration{}).
			Where("id = ? AND user_id = ? AND duty_date = ?", duty.ID, duty.UserID, previous).
			Updates(map[string]any{
				"duty_date": target,
				"building":  duty.Building,
				"floor":     duty.Floor,
				"room":      duty.Room,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return utils.ErrRegistrationNotFound
		}
		return nil
	})
}

func (s *RegistrationStorage) SaveResidence(ctx context.Context, userID int64, building, room int32, confirmEviction bool) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if building != 0 {
			if err := tx.Exec("INSERT INTO campus_residences(user_id, building, room) VALUES (?, ?, ?::integer::text) ON CONFLICT (user_id) DO NOTHING", userID, building, room).Error; err != nil {
				return err
			}
		}
		var previous int32
		err := tx.Raw("SELECT building FROM campus_residences WHERE user_id = ? FOR UPDATE", userID).Row().Scan(&previous)
		if errors.Is(err, sql.ErrNoRows) && building == 0 {
			return nil
		}
		if err != nil {
			return err
		}
		if err := checkDutyEnabled(tx, previous, building); err != nil {
			return err
		}
		upcoming := tx.Where("user_id = ? AND duty_date >= (now() AT TIME ZONE 'Asia/Vladivostok')::date", userID)
		if building == 0 {
			if !confirmEviction {
				var count int64
				if err := upcoming.Model(&models.Registration{}).Count(&count).Error; err != nil {
					return err
				}
				if count > 0 {
					return utils.ErrEvictionConfirmation
				}
			} else if err := upcoming.Delete(&models.Registration{}).Error; err != nil {
				return err
			}
			return tx.Exec("DELETE FROM campus_residences WHERE user_id = ?", userID).Error
		}
		if err := tx.Exec("UPDATE campus_residences SET building = ?, room = ?::integer::text WHERE user_id = ?", building, room, userID).Error; err != nil {
			return err
		}
		return mapWriteError(upcoming.Model(&models.Registration{}).Updates(map[string]any{
			"building": building, "floor": room / 100, "room": room,
		}).Error)
	})
}

func mapWriteError(err error) error {
	if err == nil || errors.Is(err, utils.ErrRegistrationNotFound) {
		return err
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		switch pgErr.ConstraintName {
		case "uq_dorm_reg_user_month":
			return utils.ErrDutyMonthTaken
		case "uq_dorm_reg_floor_date", "dormitory_registrations_user_id_duty_date_key":
			return utils.ErrDutySlotTaken
		}
	}
	return fmt.Errorf("persist dormitory registration: %w", err)
}
