package service

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/storage"
	"dvgmu/test/internal/utils"
	enum "fesmu/contract/mdm/enum"
)

type teachingDirectory interface {
	MDMTeachingSectors(context.Context, int64) (map[int64]string, error)
}

func (s *TestService) teachingSectors(ctx context.Context, userID int64) (map[int64]string, error) {
	directory, ok := s.mdm.(teachingDirectory)
	if !ok {
		return nil, utils.ErrPermissionDenied
	}
	return directory.MDMTeachingSectors(ctx, userID)
}

func (s *TestService) TeachingAssignments(ctx context.Context, userID int64) (map[int64]string, []storage.TeachingAssignment, error) {
	sectors, err := s.teachingSectors(ctx, userID)
	if err != nil {
		return nil, nil, err
	}
	assignments, err := s.storage.TeachingAssignments(ctx)
	return sectors, assignments, err
}

func (s *TestService) SaveTeachingAssignment(ctx context.Context, userID int64, subject string, ids []int64) error {
	sectors, err := s.teachingSectors(ctx, userID)
	if err != nil {
		return err
	}
	subject = strings.TrimSpace(subject)
	if subject == "" || utf8.RuneCountInString(subject) > 250 {
		return utils.ErrInvalidTest
	}
	seen := make(map[int64]bool)
	unique := make([]int64, 0, len(ids))
	for _, id := range ids {
		if _, ok := sectors[id]; !ok || id <= 0 {
			return fmt.Errorf("%w: unknown teaching department", utils.ErrInvalidTest)
		}
		if !seen[id] {
			unique = append(unique, id)
			seen[id] = true
		}
	}
	sort.Slice(unique, func(i, j int) bool { return unique[i] < unique[j] })
	return s.storage.SaveTeachingAssignment(ctx, subject, unique)
}

func (s *TestService) applyTeachingAssignment(ctx context.Context, userID int64, test *models.Test) error {
	ids, err := s.storage.TeachingAssignment(ctx, test.Subject)
	if err != nil {
		return err
	}
	global, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
	if err != nil {
		return err
	}
	if !global {
		sectors, err := s.mdm.MDMTeachingSectorIDs(ctx, userID)
		if err != nil {
			return fmt.Errorf("resolve teacher department from MDM: %w", err)
		}
		if len(ids) == 0 || !intersectsSectorIDs(ids, sectors) {
			return fmt.Errorf("%w: subject is not assigned to the teacher's department", utils.ErrPermissionDenied)
		}
	}
	test.TeachingSectorIDs = append([]int64{}, ids...)
	return nil
}

func (s *TestService) TeachingSubjects(ctx context.Context, userID int64) ([]string, error) {
	if err := s.requireTestManager(ctx, userID, "current"); err != nil {
		return nil, err
	}
	global, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
	if err != nil {
		return nil, err
	}
	var sectors []int64
	if !global {
		sectors, err = s.mdm.MDMTeachingSectorIDs(ctx, userID)
		if err != nil {
			return nil, err
		}
	}
	assignments, err := s.storage.TeachingAssignments(ctx)
	if err != nil {
		return nil, err
	}
	var subjects []string
	for _, row := range assignments {
		if global || intersectsSectorIDs(row.SectorIDs, sectors) {
			subjects = append(subjects, row.Subject)
		}
	}
	return subjects, nil
}
