package service

import "context"

func (s *ServiceSettingsService) GetSLA(ctx context.Context, id int64) (int32, int32, bool, error) {
	if id <= 0 {
		return 0, 0, false, ErrInvalidServiceSettings
	}
	return s.storage.GetSLA(ctx, id)
}

func (s *ServiceSettingsService) UpdateSLA(ctx context.Context, id int64, minutes int32, hours *int32, overdue bool) error {
	if id <= 0 || minutes < 0 || hours != nil && (*hours < -1 || *hours > 8760) {
		return ErrInvalidServiceSettings
	}
	return s.storage.UpdateSLA(ctx, id, minutes, hours, overdue)
}
