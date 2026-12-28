package storage

import (
	"context"
	"database/sql"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *ServiceSettingsStorage) GetRooms(ctx context.Context, serviceID int64) (models.ServiceRoomMode, []models.ServiceRoom, error) {
	var service models.Service
	var rooms []models.ServiceRoom
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Select("room_mode").Take(&service, serviceID).Error; err != nil {
			return err
		}
		return tx.Where("service_id = ?", serviceID).Order("room_name, room_id").Find(&rooms).Error
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return service.RoomMode, rooms, err
}

func (s *ServiceSettingsStorage) ReplaceRooms(ctx context.Context, serviceID int64, mode models.ServiceRoomMode, rooms []models.ServiceRoom) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id", "certificate_journal").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&service, serviceID).Error; err != nil {
			return err
		}
		if service.CertificateJournal && mode != models.ServiceRoomNone {
			return ErrJournalOptions
		}
		if err := tx.Where("service_id = ?", serviceID).Delete(&models.ServiceRoom{}).Error; err != nil {
			return err
		}
		if err := tx.Model(&service).Update("room_mode", mode).Error; err != nil {
			return err
		}
		if len(rooms) == 0 {
			return nil
		}
		return tx.Create(&rooms).Error
	})
}
