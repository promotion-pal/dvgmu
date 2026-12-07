package storage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/utils"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *TestStorage) BanksList(ctx context.Context, testTypes []string) ([]models.TestBank, error) {
	var banks []models.TestBank
	query := s.db.WithContext(ctx).Order("updated_at DESC, id DESC")
	if len(testTypes) == 0 {
		return banks, nil
	}
	if err := query.Where("test_type IN ?", testTypes).Find(&banks).Error; err != nil {
		return nil, fmt.Errorf("list test banks: %w", err)
	}
	return banks, nil
}

func (s *TestStorage) BankFetch(ctx context.Context, bankID int64) (*models.TestBank, error) {
	var bank models.TestBank
	if err := s.db.WithContext(ctx).First(&bank, bankID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrBankNotFound
	} else if err != nil {
		return nil, fmt.Errorf("fetch test bank: %w", err)
	}
	return &bank, nil
}

func (s *TestStorage) BankVariantsList(ctx context.Context, bankIDs []int64) ([]models.BankVariant, error) {
	var variants []models.BankVariant
	if len(bankIDs) == 0 {
		return variants, nil
	}
	if err := s.db.WithContext(ctx).Where("bank_id IN ?", bankIDs).Order("id DESC").Find(&variants).Error; err != nil {
		return nil, fmt.Errorf("list generated test variants: %w", err)
	}
	return variants, nil
}

func (s *TestStorage) BankSave(ctx context.Context, bank *models.TestBank) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if bank.ID == 0 {
			bank.Revision = 1
			if err := tx.Create(bank).Error; err != nil {
				return fmt.Errorf("create test bank: %w", err)
			}
			return nil
		}
		if bank.ID < 0 || bank.Revision <= 0 {
			return utils.ErrBankConflict
		}
		sections, err := json.Marshal(bank.Sections)
		if err != nil {
			return fmt.Errorf("encode test bank sections: %w", err)
		}
		result := tx.Model(&models.TestBank{}).
			Where("id = ? AND revision = ?", bank.ID, bank.Revision).
			Updates(map[string]any{
				"revision": gorm.Expr("revision + 1"),
				"title":    bank.Title, "test_type": bank.Type, "exam_kind": bank.ExamKind,
				"specialty": bank.Specialty, "discipline": bank.Discipline, "faculty_code": bank.FacultyCode,
				"course": bank.Course, "academic_year": bank.AcademicYear, "season": bank.Season,
				"variant_count": bank.VariantCount, "duration_minutes": bank.DurationMinutes,
				"excellent_from_percent": bank.ExcellentFromPercent, "good_from_percent": bank.GoodFromPercent,
				"satisfactory_from_percent": bank.SatisfactoryFromPercent, "sections": gorm.Expr("?::jsonb", string(sections)),
				"updated_at": bank.UpdatedAt,
			})
		if result.Error != nil {
			return fmt.Errorf("update test bank: %w", result.Error)
		}
		if result.RowsAffected == 0 {
			var exists int64
			if err := tx.Model(&models.TestBank{}).Where("id = ?", bank.ID).Count(&exists).Error; err != nil {
				return fmt.Errorf("check test bank revision: %w", err)
			}
			if exists == 0 {
				return utils.ErrBankNotFound
			}
			return utils.ErrBankConflict
		}
		bank.Revision++
		return nil
	})
}

func (s *TestStorage) BankDelete(ctx context.Context, bankID, revision int64) error {
	result := s.db.WithContext(ctx).Where("id = ? AND revision = ?", bankID, revision).Delete(&models.TestBank{})
	if result.Error != nil {
		return fmt.Errorf("delete test bank: %w", result.Error)
	}
	if result.RowsAffected > 0 {
		return nil
	}
	var exists int64
	if err := s.db.WithContext(ctx).Model(&models.TestBank{}).Where("id = ?", bankID).Count(&exists).Error; err != nil {
		return fmt.Errorf("check test bank for deletion: %w", err)
	}
	if exists == 0 {
		return utils.ErrBankNotFound
	}
	return utils.ErrBankConflict
}

func (s *TestStorage) BankGenerate(ctx context.Context, bankID, revision int64, tests []models.Test, durationMinutes int32) ([]models.BankVariant, error) {
	var variants []models.BankVariant
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var bank models.TestBank
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&bank, bankID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrBankNotFound
		} else if err != nil {
			return fmt.Errorf("lock test bank: %w", err)
		}
		if bank.Revision != revision {
			return utils.ErrBankConflict
		}
		variants = make([]models.BankVariant, 0, len(tests))
		for i := range tests {
			test := &tests[i]
			questions := test.Questions
			test.Questions = nil
			if err := tx.Omit(clause.Associations).Create(test).Error; err != nil {
				return fmt.Errorf("create generated test %d: %w", i+1, err)
			}
			test.Questions = questions
			if err := insertQuestions(tx, test); err != nil {
				return err
			}
			variant := models.BankVariant{
				BankID: bank.ID, BankRevision: bank.Revision, TestID: test.ID,
				Title: test.Title, DurationMinutes: durationMinutes, CreatedAt: test.CreatedAt,
			}
			if err := tx.Create(&variant).Error; err != nil {
				return fmt.Errorf("save generated test reference %d: %w", i+1, err)
			}
			variants = append(variants, variant)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return variants, nil
}
