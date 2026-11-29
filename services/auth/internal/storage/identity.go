package storage

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"dvgmu/auth/internal/utils"
	"gorm.io/gorm"
)

type AuthIdentity struct {
	ID           int64     `gorm:"primaryKey;autoIncrement"`
	MDMUserID    int64     `gorm:"not null;uniqueIndex"`
	Subject      string    `gorm:"size:128;not null;uniqueIndex"`
	Email        string    `gorm:"size:320;not null;uniqueIndex"`
	PasswordHash string    `gorm:"not null"`
	CreatedAt    time.Time `gorm:"not null"`
	UpdatedAt    time.Time `gorm:"not null"`
}

func (AuthIdentity) TableName() string { return "auth_identities" }

type IdentityStore struct {
	db *gorm.DB
}

func NewIdentityStore(db *gorm.DB) *IdentityStore { return &IdentityStore{db: db} }

func (s *IdentityStore) ByEmail(ctx context.Context, email string) (*AuthIdentity, error) {
	var identity AuthIdentity
	err := s.db.WithContext(ctx).Where("email = ?", strings.ToLower(strings.TrimSpace(email))).First(&identity).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrIdentityNotFound
	}
	return &identity, err
}

func (s *IdentityStore) BySubject(ctx context.Context, subject string) (*AuthIdentity, error) {
	var identity AuthIdentity
	err := s.db.WithContext(ctx).Where("subject = ?", subject).First(&identity).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrIdentityNotFound
	}
	return &identity, err
}

func (s *IdentityStore) Upsert(ctx context.Context, identity *AuthIdentity) error {
	var current AuthIdentity
	err := s.db.WithContext(ctx).Where("mdm_user_id = ?", identity.MDMUserID).First(&current).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return s.db.WithContext(ctx).Create(identity).Error
	}
	if err != nil {
		return err
	}
	return s.db.WithContext(ctx).Model(&current).Updates(map[string]any{
		"subject":       identity.Subject,
		"email":         identity.Email,
		"password_hash": identity.PasswordHash,
	}).Error
}

func (s *IdentityStore) SetPassword(ctx context.Context, userID int64, email, passwordHash string) error {
	var identity AuthIdentity
	err := s.db.WithContext(ctx).Where("mdm_user_id = ?", userID).First(&identity).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		identity = AuthIdentity{MDMUserID: userID, Subject: fmt.Sprintf("auth-user-%d", userID), Email: strings.ToLower(strings.TrimSpace(email)), PasswordHash: passwordHash, CreatedAt: time.Now(), UpdatedAt: time.Now()}
		return s.db.WithContext(ctx).Create(&identity).Error
	}
	if err != nil {
		return err
	}
	return s.db.WithContext(ctx).Model(&identity).Updates(map[string]any{"email": strings.ToLower(strings.TrimSpace(email)), "password_hash": passwordHash, "updated_at": time.Now()}).Error
}
