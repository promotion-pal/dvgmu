package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"gorm.io/gorm"
)

type TeachingAssignment struct {
	SubjectKey string `gorm:"primaryKey;column:subject_key"`
	Subject    string
	SectorIDs  []int64 `gorm:"column:sector_ids;serializer:json;type:jsonb"`
}

func (TeachingAssignment) TableName() string { return "test_teaching_assignments" }

func teachingSubjectKey(subject string) string { return strings.ToLower(strings.TrimSpace(subject)) }

func (s *TestStorage) TeachingAssignments(ctx context.Context) ([]TeachingAssignment, error) {
	var rows []TeachingAssignment
	err := s.db.WithContext(ctx).Order("subject").Find(&rows).Error
	return rows, err
}

func (s *TestStorage) TeachingAssignment(ctx context.Context, subject string) ([]int64, error) {
	var row TeachingAssignment
	err := s.db.WithContext(ctx).Where("subject_key = ?", teachingSubjectKey(subject)).First(&row).Error
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	return row.SectorIDs, err
}

// Update the mapping and existing current-control banks together. Issued
// sessions retain their snapshots.
func (s *TestStorage) SaveTeachingAssignment(ctx context.Context, subject string, ids []int64) error {
	key := teachingSubjectKey(subject)
	encoded, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if len(ids) == 0 {
			if err := tx.Where("subject_key = ?", key).Delete(&TeachingAssignment{}).Error; err != nil {
				return err
			}
		} else {
			if err := tx.Exec("INSERT INTO test_teaching_assignments (subject_key, subject, sector_ids) VALUES (?, ?, ?::jsonb) ON CONFLICT (subject_key) DO UPDATE SET subject = EXCLUDED.subject, sector_ids = EXCLUDED.sector_ids, updated_at = now()", key, strings.TrimSpace(subject), string(encoded)).Error; err != nil {
				return err
			}
		}
		if err := tx.Exec("UPDATE tests SET teaching_sector_ids = ?::jsonb WHERE test_type = 'current' AND lower(btrim(subject)) = ?", string(encoded), key).Error; err != nil {
			return fmt.Errorf("update current test scopes: %w", err)
		}
		return nil
	})
}
