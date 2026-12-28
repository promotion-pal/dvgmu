package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrCertificateStatus = errors.New("Этот код закреплён за журналом справок. У служебного статуса можно изменить только название, цвет и порядок сортировки.")

func IsCertificateStatus(code string) bool {
	switch code {
	case "certificate-ready", "certificate-signature", "certificate-done", "certificate-refused":
		return true
	}
	return false
}

type StatusStorage struct {
	db *gorm.DB
}

func NewStatusStorage(db *gorm.DB) *StatusStorage {
	return &StatusStorage{db: db}
}

func (s *StatusStorage) Create(ctx context.Context, status *models.Status) error {
	if IsCertificateStatus(status.Code) {
		return ErrCertificateStatus
	}
	return s.db.WithContext(ctx).Create(status).Error
}

func (s *StatusStorage) Get(ctx context.Context, id int64) (models.Status, error) {
	var status models.Status
	err := s.db.WithContext(ctx).First(&status, id).Error
	return status, err
}

func (s *StatusStorage) List(ctx context.Context, after *models.StatusCursor, active *bool, limit int) ([]models.Status, error) {
	var statuses []models.Status
	query := s.db.WithContext(ctx)
	if after != nil {
		query = query.Where("(sort_order, id) > (?, ?)", after.SortOrder, after.ID)
	}
	if active != nil {
		query = query.Where("active = ?", *active)
	}
	err := query.Order("sort_order ASC, id ASC").Limit(limit).Find(&statuses).Error
	return statuses, err
}

func (s *StatusStorage) Update(ctx context.Context, id int64, changes map[string]any) (models.Status, error) {
	var status models.Status
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Take(&status, id).Error; err != nil {
			return err
		}
		protected := IsCertificateStatus(status.Code)
		if code, ok := changes["code"].(string); ok && code != status.Code && (protected || IsCertificateStatus(code)) {
			return ErrCertificateStatus
		}
		if protected && (changes["active"] == false || changes["terminal"] != nil && changes["terminal"] != status.Terminal) {
			return ErrCertificateStatus
		}
		return tx.Model(&status).Clauses(clause.Returning{}).Updates(changes).Error
	})
	return status, err
}

func (s *StatusStorage) Delete(ctx context.Context, id int64) (models.Status, error) {
	var status models.Status
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Take(&status, id).Error; err != nil {
			return err
		}
		if IsCertificateStatus(status.Code) {
			return ErrCertificateStatus
		}
		return tx.Delete(&status).Error
	})
	return status, err
}
