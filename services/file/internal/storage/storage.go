package storage

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"dvgmu/file/internal/domain/models"
	"fesmu/contract/file/enum"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type DatabaseConfig struct{ Host, Port, User, Password, Name, SSLMode string }

func Open(cfg DatabaseConfig, log *slog.Logger) (*gorm.DB, error) {
	dsn := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=%s", cfg.Host, cfg.Port, cfg.User, cfg.Password, cfg.Name, cfg.SSLMode)
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		return nil, fmt.Errorf("open file database: %w", err)
	}
	log.Info("connected to file database", "dbname", cfg.Name)
	return db, nil
}

type Repository struct{ db *gorm.DB }

func NewRepository(db *gorm.DB) *Repository { return &Repository{db: db} }
func (r *Repository) Create(ctx context.Context, f *models.File) error {
	return r.db.WithContext(ctx).Create(f).Error
}
func (r *Repository) FetchByID(ctx context.Context, id int64) (*models.File, error) {
	var f models.File
	err := r.db.WithContext(ctx).First(&f, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &f, err
}
func (r *Repository) FetchByUser(ctx context.Context, id int64) ([]models.File, error) {
	var files []models.File
	err := r.db.WithContext(ctx).Where("user_id = ?", id).Order("created_at DESC, id DESC").Find(&files).Error
	return files, err
}

func (r *Repository) CreateDocumentRequest(ctx context.Context, request *models.DocumentRequest) error {
	return r.db.WithContext(ctx).Create(request).Error
}

func (r *Repository) FetchDocumentRequests(ctx context.Context, userID int64) ([]models.DocumentRequest, error) {
	var requests []models.DocumentRequest
	query := r.db.WithContext(ctx)
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	}
	err := query.Order("created_at DESC, id DESC").Limit(1000).Find(&requests).Error
	return requests, err
}

func (r *Repository) FetchDocumentRequest(ctx context.Context, id int64) (*models.DocumentRequest, error) {
	var request models.DocumentRequest
	err := r.db.WithContext(ctx).First(&request, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &request, err
}

func (r *Repository) UpdateDocumentRequestStatus(ctx context.Context, id int64, status enum.DocumentRequestStatus) (*models.DocumentRequest, error) {
	now := time.Now().UTC()
	updates := map[string]any{"status": status, "updated_at": now, "completed_at": nil}
	if status == enum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_COMPLETED {
		updates["completed_at"] = now
	}
	result := r.db.WithContext(ctx).Model(&models.DocumentRequest{}).Where("id = ?", id).Updates(updates)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, nil
	}
	return r.FetchDocumentRequest(ctx, id)
}

func (r *Repository) GetDocumentTemplate(ctx context.Context, key string) (*models.DocumentTemplate, error) {
	var template models.DocumentTemplate
	err := r.db.WithContext(ctx).First(&template, "key = ?", key).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &template, err
}

func (r *Repository) SaveDocumentTemplate(ctx context.Context, key, content string) error {
	template := models.DocumentTemplate{Key: key, Content: content, UpdatedAt: time.Now().UTC()}
	return r.db.WithContext(ctx).Save(&template).Error
}
