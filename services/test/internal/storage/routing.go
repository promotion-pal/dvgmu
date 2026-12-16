package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"

	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/utils"
	"gorm.io/gorm"
)

// Each new database uses its own ID range. IDs copied from the original
// database retain their values and are located through test_store_routes.
const StoreIDRange int64 = 1_000_000_000_000_000

func NewRoutedTestStorage(base, exam, preExam, gia *gorm.DB) *TestStorage {
	return &TestStorage{db: base, stores: map[string]*TestStorage{
		"current":  NewTestStorage(base),
		"exam":     NewTestStorage(exam),
		"pre_exam": NewTestStorage(preExam),
		"gia":      NewTestStorage(gia),
	}}
}

func (s *TestStorage) storeForType(kind string) (*TestStorage, error) {
	store, ok := s.stores[kind]
	if !ok {
		return nil, utils.ErrInvalidTest
	}
	return store, nil
}

func (s *TestStorage) storeForID(ctx context.Context, resource string, id int64) (*TestStorage, error) {
	if id >= 3*StoreIDRange {
		return s.storeForType("gia")
	}
	if id >= 2*StoreIDRange {
		return s.storeForType("pre_exam")
	}
	if id >= StoreIDRange {
		return s.storeForType("exam")
	}
	var kind string
	err := s.db.WithContext(ctx).Raw("SELECT test_type FROM test_store_routes WHERE resource = ? AND id = ?", resource, id).Row().Scan(&kind)
	if errors.Is(err, sql.ErrNoRows) {
		return s.stores["current"], nil
	}
	if err != nil {
		return nil, fmt.Errorf("resolve %s storage: %w", resource, err)
	}
	return s.storeForType(kind)
}

func (s *TestStorage) listAllTestsList(ctx context.Context) ([]models.Test, error) {
	var result []models.Test
	for _, kind := range []string{"current", "exam", "pre_exam", "gia"} {
		items, err := s.stores[kind].TestsList(ctx, kind)
		if err != nil {
			return nil, err
		}
		result = append(result, items...)
	}
	sort.SliceStable(result, func(i, j int) bool {
		if result[i].CreatedAt.Equal(result[j].CreatedAt) {
			return result[i].ID > result[j].ID
		}
		return result[i].CreatedAt.After(result[j].CreatedAt)
	})
	return result, nil
}

func (s *TestStorage) listAllTestSessionsList(ctx context.Context) ([]models.Session, error) {
	var result []models.Session
	for _, kind := range []string{"current", "exam", "pre_exam", "gia"} {
		items, err := s.stores[kind].TestSessionsList(ctx, kind)
		if err != nil {
			return nil, err
		}
		result = append(result, items...)
	}
	sortSessions(result)
	return result, nil
}

func sortSessions(sessions []models.Session) {
	sort.SliceStable(sessions, func(i, j int) bool {
		if sessions[i].CreatedAt.Equal(sessions[j].CreatedAt) {
			return sessions[i].ID > sessions[j].ID
		}
		return sessions[i].CreatedAt.After(sessions[j].CreatedAt)
	})
}

func (s *TestStorage) listStudentSessions(ctx context.Context, userID int64, groupCode string, facultyCode, course int32) ([]models.StudentSession, error) {
	var result []models.StudentSession
	for _, kind := range []string{"current", "exam", "pre_exam", "gia"} {
		items, err := s.stores[kind].studentSessionsList(ctx, userID, groupCode, facultyCode, course, kind)
		if err != nil {
			return nil, err
		}
		result = append(result, items...)
	}
	sort.SliceStable(result, func(i, j int) bool {
		a, b := result[i].Session, result[j].Session
		if a.CreatedAt.Equal(b.CreatedAt) {
			return a.ID > b.ID
		}
		return a.CreatedAt.After(b.CreatedAt)
	})
	return result, nil
}
