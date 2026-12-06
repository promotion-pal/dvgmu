package service

import "context"

func (s *ServiceSettingsService) GetSLA(ctx context.Context, id int64) (int32, error) {
	if id <= 0 {
		return 0, ErrInvalidServiceSettings
	}
	return s.storage.GetSLA(ctx, id)
}

func (s *ServiceSettingsService) UpdateSLA(ctx context.Context, id int64, minutes int32) error {
	if id <= 0 || minutes < 0 {
		return ErrInvalidServiceSettings
	}
	return s.storage.UpdateSLA(ctx, id, minutes)
}
