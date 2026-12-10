package service

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	api "fesmu/contract/tasks/service"
)

var ErrInvalidServiceSettings = errors.New("provide positive service, status and priority IDs")

type ServiceSettingsService struct {
	storage *storage.ServiceSettingsStorage
	rooms   RoomDirectory
}

func NewServiceSettingsService(storage *storage.ServiceSettingsStorage, rooms RoomDirectory) *ServiceSettingsService {
	return &ServiceSettingsService{storage: storage, rooms: rooms}
}

func (s *ServiceSettingsService) Get(ctx context.Context, serviceID int64) (models.ServiceSettings, error) {
	if serviceID <= 0 {
		return models.ServiceSettings{}, ErrInvalidServiceSettings
	}
	return s.storage.Get(ctx, serviceID)
}

func (s *ServiceSettingsService) Update(ctx context.Context, settings models.ServiceSettings) error {
	if settings.ServiceID <= 0 || settings.InitialStatusID <= 0 || settings.DefaultPriorityID <= 0 {
		return ErrInvalidServiceSettings
	}
	return s.storage.Update(ctx, settings)
}

var ErrInvalidStartTransition = errors.New("provide a positive service ID and two distinct positive status IDs")

func (s *ServiceSettingsService) GetStartTransition(ctx context.Context, serviceID int64) (models.ServiceStartTransition, error) {
	if serviceID <= 0 {
		return models.ServiceStartTransition{}, ErrInvalidStartTransition
	}
	return s.storage.GetStartTransition(ctx, serviceID)
}

func (s *ServiceSettingsService) UpdateStartTransition(ctx context.Context, serviceID int64, transition *models.ServiceStartTransition) error {
	if serviceID <= 0 {
		return ErrInvalidStartTransition
	}
	if transition != nil {
		if transition.FromStatusID <= 0 || transition.ToStatusID <= 0 || transition.FromStatusID == transition.ToStatusID {
			return ErrInvalidStartTransition
		}
		transition.ServiceID = serviceID
	}
	return s.storage.UpdateStartTransition(ctx, serviceID, transition)
}

var ErrInvalidCompleteTransition = errors.New("provide a positive service ID and two distinct positive status IDs")

func (s *ServiceSettingsService) GetCompleteTransition(ctx context.Context, serviceID int64) (models.ServiceCompleteTransition, error) {
	if serviceID <= 0 {
		return models.ServiceCompleteTransition{}, ErrInvalidCompleteTransition
	}
	return s.storage.GetCompleteTransition(ctx, serviceID)
}

func (s *ServiceSettingsService) UpdateCompleteTransition(ctx context.Context, serviceID int64, transition *models.ServiceCompleteTransition) error {
	if serviceID <= 0 {
		return ErrInvalidCompleteTransition
	}
	if transition != nil {
		if transition.FromStatusID <= 0 || transition.ToStatusID <= 0 || transition.FromStatusID == transition.ToStatusID {
			return ErrInvalidCompleteTransition
		}
		transition.ServiceID = serviceID
	}
	return s.storage.UpdateCompleteTransition(ctx, serviceID, transition)
}

func (s *ServiceSettingsService) GetAutoPriorityRules(ctx context.Context, serviceID int64) (*api.AutoPriorityRules, error) {
	return s.storage.GetAutoPriorityRules(ctx, serviceID)
}

func (s *ServiceSettingsService) UpdateAutoPriorityRules(ctx context.Context, serviceID int64, config *api.AutoPriorityRules) error {
	return s.storage.UpdateAutoPriorityRules(ctx, serviceID, config)
}
