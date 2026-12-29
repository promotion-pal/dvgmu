package storage

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"dvgmu/auth/internal/utils"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type AuthIdentity struct {
	ID                 int64     `gorm:"primaryKey;autoIncrement"`
	MDMUserID          int64     `gorm:"not null;uniqueIndex"`
	Subject            string    `gorm:"size:128;not null;uniqueIndex"`
	Email              *string   `gorm:"size:320;uniqueIndex"`
	PasswordHash       string    `gorm:"not null"`
	StudentPasswordSet bool      `gorm:"not null;default:true"`
	CreatedAt          time.Time `gorm:"not null"`
	UpdatedAt          time.Time `gorm:"not null"`
}

type StudentActivation struct {
	MDMUserID int64     `gorm:"primaryKey"`
	TokenHash string    `gorm:"size:64;not null;uniqueIndex"`
	Email     string    `gorm:"size:320;not null"`
	ExpiresAt time.Time `gorm:"not null;index"`
	CreatedAt time.Time `gorm:"not null"`
}

func (StudentActivation) TableName() string { return "auth_student_activations" }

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

func (s *IdentityStore) ByLogin(ctx context.Context, login string) (*AuthIdentity, error) {
	login = strings.ToLower(strings.TrimSpace(login))
	var identity AuthIdentity
	err := s.db.WithContext(ctx).Where("email = ? OR mdm_user_id IN (SELECT mdm_user_id FROM auth_identity_aliases WHERE login = ?)", login, login).First(&identity).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrIdentityNotFound
	}
	return &identity, err
}

func (s *IdentityStore) AliasType(ctx context.Context, userID int64, login string) (string, error) {
	var alias AuthIdentityAlias
	err := s.db.WithContext(ctx).
		Where("mdm_user_id = ? AND login = ?", userID, strings.ToLower(strings.TrimSpace(login))).
		First(&alias).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", nil
	}
	return alias.Type, err
}

func (s *IdentityStore) CreateStudentActivation(ctx context.Context, userID int64, email, tokenHash string, expiresAt time.Time) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var identity AuthIdentity
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("mdm_user_id = ? AND student_password_set = false", userID).First(&identity).Error; err != nil {
			return err
		}
		var existing StudentActivation
		err := tx.Where("mdm_user_id = ?", userID).First(&existing).Error
		if err == nil && time.Since(existing.CreatedAt) < time.Minute {
			return utils.ErrActivationRateLimited
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		activation := StudentActivation{MDMUserID: userID, Email: strings.ToLower(strings.TrimSpace(email)), TokenHash: tokenHash, ExpiresAt: expiresAt, CreatedAt: time.Now()}
		return tx.Save(&activation).Error
	})
}

func (s *IdentityStore) ActivateStudent(ctx context.Context, tokenHash, passwordHash string) (int64, error) {
	var userID int64
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var activation StudentActivation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("token_hash = ? AND expires_at > ?", tokenHash, time.Now()).First(&activation).Error; err != nil {
			return err
		}
		result := tx.Model(&AuthIdentity{}).Where("mdm_user_id = ? AND student_password_set = false", activation.MDMUserID).Updates(map[string]any{
			"email": activation.Email, "password_hash": passwordHash, "student_password_set": true, "updated_at": time.Now(),
		})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		if err := tx.Delete(&activation).Error; err != nil {
			return err
		}
		if err := tx.Where("mdm_user_id = ?", activation.MDMUserID).Delete(&StudentActivation{}).Error; err != nil {
			return err
		}
		userID = activation.MDMUserID
		return nil
	})
	return userID, err
}

func (s *IdentityStore) StudentActivationUserID(ctx context.Context, tokenHash string) (int64, error) {
	var activation StudentActivation
	err := s.db.WithContext(ctx).Where("token_hash = ? AND expires_at > ?", tokenHash, time.Now()).First(&activation).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, gorm.ErrRecordNotFound
	}
	return activation.MDMUserID, err
}

func (s *IdentityStore) ReplaceAliases(ctx context.Context, userID int64, aliases []string) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("mdm_user_id = ? AND login_type = ?", userID, "record_book").Delete(&AuthIdentityAlias{}).Error; err != nil {
			return err
		}
		for _, alias := range aliases {
			alias = strings.ToLower(strings.TrimSpace(alias))
			if alias == "" {
				continue
			}
			if err := tx.Create(&AuthIdentityAlias{MDMUserID: userID, Login: alias, Type: "record_book"}).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

type AuthIdentityAlias struct {
	ID        int64  `gorm:"primaryKey;autoIncrement"`
	MDMUserID int64  `gorm:"not null;index"`
	Login     string `gorm:"size:255;not null;uniqueIndex"`
	Type      string `gorm:"column:login_type;size:32;not null"`
}

func (AuthIdentityAlias) TableName() string { return "auth_identity_aliases" }

func (s *IdentityStore) BySubject(ctx context.Context, subject string) (*AuthIdentity, error) {
	var identity AuthIdentity
	err := s.db.WithContext(ctx).Where("subject = ?", subject).First(&identity).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrIdentityNotFound
	}
	return &identity, err
}

func (s *IdentityStore) ByUserID(ctx context.Context, userID int64) (*AuthIdentity, error) {
	var identity AuthIdentity
	err := s.db.WithContext(ctx).Where("mdm_user_id = ?", userID).First(&identity).Error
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
	email = strings.ToLower(strings.TrimSpace(email))
	var emailValue *string
	if email != "" {
		emailValue = &email
	}
	var identity AuthIdentity
	err := s.db.WithContext(ctx).Where("mdm_user_id = ?", userID).First(&identity).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		identity = AuthIdentity{MDMUserID: userID, Subject: fmt.Sprintf("auth-user-%d", userID), Email: emailValue, PasswordHash: passwordHash, CreatedAt: time.Now(), UpdatedAt: time.Now()}
		return s.db.WithContext(ctx).Create(&identity).Error
	}
	if err != nil {
		return err
	}
	return s.db.WithContext(ctx).Model(&identity).Updates(map[string]any{"email": emailValue, "password_hash": passwordHash, "student_password_set": true, "updated_at": time.Now()}).Error
}

func (s *IdentityStore) ChangePassword(ctx context.Context, userID int64, currentPassword, passwordHash string) error {
	var identity AuthIdentity
	if err := s.db.WithContext(ctx).Where("mdm_user_id = ?", userID).First(&identity).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrIdentityNotFound
		}
		return err
	}
	if bcrypt.CompareHashAndPassword([]byte(identity.PasswordHash), []byte(currentPassword)) != nil {
		return utils.ErrInvalidCurrentPassword
	}
	return s.db.WithContext(ctx).Model(&identity).Updates(map[string]any{"password_hash": passwordHash, "student_password_set": true, "updated_at": time.Now()}).Error
}
