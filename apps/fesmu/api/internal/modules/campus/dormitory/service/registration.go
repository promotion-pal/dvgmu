package service

import (
	"context"
	"time"

	"dvgmu/api/internal/modules/campus/dormitory/domain/models"
	"dvgmu/api/internal/modules/campus/dormitory/utils"
)

type RegistrationRepository interface {
	Create(context.Context, *models.Registration) error
	ByID(context.Context, int64) (*models.Registration, error)
	Fetch(context.Context, *int64, *time.Time, *time.Time) ([]models.Registration, error)
	FetchByUserIDs(context.Context, []int64, *time.Time, *time.Time) ([]models.Registration, error)
	UpdateDate(context.Context, *models.Registration, time.Time) error
}

type RegistrationService struct{ repository RegistrationRepository }

func NewRegistrationService(repository RegistrationRepository) *RegistrationService {
	return &RegistrationService{repository: repository}
}

func (s *RegistrationService) Create(ctx context.Context, userID int64, dutyDate, now time.Time) (*models.Registration, error) {
	date := calendarDate(dutyDate)
	if userID <= 0 || date.IsZero() {
		return nil, utils.ErrInvalidRegistration
	}
	now = businessTime(now)
	nextMonth := time.Date(now.Year(), now.Month()+1, 1, 0, 0, 0, 0, now.Location())
	if date.Year() != nextMonth.Year() || date.Month() != nextMonth.Month() {
		return nil, utils.ErrNotNextMonth
	}
	registration := &models.Registration{UserID: userID, DutyDate: date}
	if err := s.repository.Create(ctx, registration); err != nil {
		return nil, err
	}
	return registration, nil
}

func businessTime(value time.Time) time.Time {
	location, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		location = time.FixedZone("Asia/Vladivostok", 10*60*60)
	}
	return value.In(location)
}

func NextDutyMonthRange(now time.Time) (time.Time, time.Time) {
	localNow := businessTime(now)
	start := time.Date(localNow.Year(), localNow.Month()+1, 1, 0, 0, 0, 0, localNow.Location())
	end := start.AddDate(0, 1, -1)
	return time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, time.UTC),
		time.Date(end.Year(), end.Month(), end.Day(), 0, 0, 0, 0, time.UTC)
}

func (s *RegistrationService) AdminCreate(ctx context.Context, userID int64, dutyDate time.Time) (*models.Registration, error) {
	date := calendarDate(dutyDate)
	if date.IsZero() || userID <= 0 {
		return nil, utils.ErrInvalidRegistration
	}
	registration := &models.Registration{UserID: userID, DutyDate: date, ByAdmin: true}
	if err := s.repository.Create(ctx, registration); err != nil {
		return nil, err
	}
	return registration, nil
}

func (s *RegistrationService) Edit(ctx context.Context, id int64, dutyDate time.Time) (*models.Registration, error) {
	date := calendarDate(dutyDate)
	if id <= 0 || date.IsZero() {
		return nil, utils.ErrInvalidRegistration
	}
	registration, err := s.repository.ByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := s.repository.UpdateDate(ctx, registration, date); err != nil {
		return nil, err
	}
	registration.DutyDate = date
	return registration, nil
}

func (s *RegistrationService) ByID(ctx context.Context, id int64) (*models.Registration, error) {
	if id <= 0 {
		return nil, utils.ErrRegistrationNotFound
	}
	return s.repository.ByID(ctx, id)
}

func (s *RegistrationService) Fetch(ctx context.Context, userID *int64, startDate, endDate *time.Time) ([]models.Registration, error) {
	return s.repository.Fetch(ctx, userID, startDate, endDate)
}

func (s *RegistrationService) FetchByUserIDs(ctx context.Context, userIDs []int64, startDate, endDate *time.Time) ([]models.Registration, error) {
	return s.repository.FetchByUserIDs(ctx, userIDs, startDate, endDate)
}

func calendarDate(value time.Time) time.Time {
	if value.IsZero() {
		return time.Time{}
	}
	value = value.UTC()
	return time.Date(value.Year(), value.Month(), value.Day(), 0, 0, 0, 0, time.UTC)
}
