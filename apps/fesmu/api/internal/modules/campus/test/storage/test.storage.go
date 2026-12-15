package storage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"dvgmu/api/internal/modules/campus/test/domain/models"
	"dvgmu/api/internal/modules/campus/test/utils"
)

type TestStorage struct {
	db *gorm.DB
}

func NewTestStorage(db *gorm.DB) *TestStorage {
	return &TestStorage{db: db}
}

func (s *TestStorage) CreateTest(ctx context.Context, test *models.Test) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		questions := test.Questions
		test.Questions = nil
		if err := tx.Omit(clause.Associations).Create(test).Error; err != nil {
			return fmt.Errorf("create test: %w", err)
		}
		test.Questions = questions
		if err := insertQuestions(tx, test); err != nil {
			return err
		}
		return nil
	})
}

func (s *TestStorage) CreateGiaVariants(ctx context.Context, sourceTestID int64, variantCount int32, quotas []models.SessionSectionQuota) ([]models.Test, error) {
	variants := make([]models.Test, 0, variantCount)
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var source models.Test
		query := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Preload("Questions", func(db *gorm.DB) *gorm.DB { return db.Where("is_active = TRUE").Order("position") }).
			Preload("Questions.Options", func(db *gorm.DB) *gorm.DB { return db.Order("position") })
		if err := query.First(&source, sourceTestID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrTestNotFound
		} else if err != nil {
			return fmt.Errorf("fetch GIA source bank: %w", err)
		}
		if source.Type != "exam" || source.ExamKind != "gia" || source.Archived || source.VariantSourceTestID != 0 {
			return utils.ErrInvalidTest
		}
		var lastSequence int64
		if err := tx.Model(&models.Test{}).
			Where("variant_source_test_id = ?", source.ID).
			Select("COALESCE(MAX((substring(title from 'Вариант ([0-9]+)$'))::bigint), 0)").
			Scan(&lastSequence).Error; err != nil {
			return fmt.Errorf("find last GIA variant number: %w", err)
		}
		byID := make(map[int64]models.Question, len(source.Questions))
		for i := range source.Questions {
			byID[source.Questions[i].ID] = source.Questions[i]
		}
		var questionCount int32
		for _, quota := range quotas {
			questionCount += quota.QuestionCount
		}
		now := time.Now().UTC()
		for index := int32(0); index < variantCount; index++ {
			selectedIDs := randomizedQuestionIDs(source.Questions, questionCount, quotas)
			if len(selectedIDs) != int(questionCount) {
				return utils.ErrInvalidTest
			}
			questions := make([]models.Question, 0, len(selectedIDs))
			for _, id := range selectedIDs {
				question, ok := byID[id]
				if !ok {
					return fmt.Errorf("selected question %d is missing from source bank", id)
				}
				options := make([]models.Option, 0, len(question.Options))
				for _, option := range question.Options {
					options = append(options, models.Option{Position: int32(len(options) + 1), Text: option.Text, IsCorrect: option.IsCorrect})
				}
				questions = append(questions, models.Question{Position: int32(len(questions) + 1), Prompt: question.Prompt, Section: question.Section, ImageFileIDs: append([]int64(nil), question.ImageFileIDs...), Options: options})
			}
			variant := models.Test{
				OwnerUserID: source.OwnerUserID, Title: fmt.Sprintf("%s · Вариант %03d", source.Title, lastSequence+int64(index)+1),
				Subject: source.Subject, Discipline: source.Discipline, FacultyCode: source.FacultyCode, Course: source.Course,
				ExcellentFromPercent: source.ExcellentFromPercent, GoodFromPercent: source.GoodFromPercent, SatisfactoryFromPercent: source.SatisfactoryFromPercent,
				Type: source.Type, ExamKind: source.ExamKind, VariantSourceTestID: source.ID, CreatedAt: now, UpdatedAt: now, Questions: questions,
			}
			variantQuestions := variant.Questions
			variant.Questions = nil
			if err := tx.Omit(clause.Associations).Create(&variant).Error; err != nil {
				return fmt.Errorf("create GIA variant %d: %w", index+1, err)
			}
			variant.Questions = variantQuestions
			if err := insertQuestions(tx, &variant); err != nil {
				return err
			}
			variant.QuestionCount = int32(len(variant.Questions))
			variants = append(variants, variant)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return variants, nil
}

func (s *TestStorage) UpdateTest(ctx context.Context, test *models.Test) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current models.Test
		if err := tx.First(&current, test.ID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrTestNotFound
		} else if err != nil {
			return fmt.Errorf("fetch test for update: %w", err)
		}
		sectorIDs := test.TeachingSectorIDs
		if sectorIDs == nil {
			sectorIDs = current.TeachingSectorIDs
		}
		if sectorIDs == nil {
			sectorIDs = []int64{}
		}
		sectorIDsJSON, err := json.Marshal(sectorIDs)
		if err != nil {
			return fmt.Errorf("encode test teaching sectors: %w", err)
		}
		if err := tx.Model(&current).Updates(map[string]any{
			"title": test.Title, "subject": test.Subject, "discipline": test.Discipline, "faculty_code": test.FacultyCode, "course": test.Course,
			"teaching_sector_ids":    gorm.Expr("?::jsonb", string(sectorIDsJSON)),
			"excellent_from_percent": test.ExcellentFromPercent, "good_from_percent": test.GoodFromPercent, "satisfactory_from_percent": test.SatisfactoryFromPercent,
			"test_type": test.Type, "exam_kind": test.ExamKind,
			"updated_at": test.UpdatedAt,
		}).Error; err != nil {
			return fmt.Errorf("update test: %w", err)
		}
		if err := tx.Model(&models.Question{}).Where("test_id = ? AND is_active = TRUE", test.ID).Update("is_active", false).Error; err != nil {
			return fmt.Errorf("archive previous test questions: %w", err)
		}
		if err := insertQuestions(tx, test); err != nil {
			return err
		}
		return nil
	})
}

func insertQuestions(tx *gorm.DB, test *models.Test) error {
	for i := range test.Questions {
		question := &test.Questions[i]
		options := question.Options
		question.TestID = test.ID
		question.Position = int32(i + 1)
		question.Options = nil
		if err := tx.Create(question).Error; err != nil {
			return fmt.Errorf("create question %d: %w", i+1, err)
		}
		for j := range options {
			options[j].QuestionID = question.ID
			options[j].Position = int32(j + 1)
			if err := tx.Create(&options[j]).Error; err != nil {
				return fmt.Errorf("create option %d for question %d: %w", j+1, i+1, err)
			}
		}
		question.Options = options
	}
	return nil
}

func (s *TestStorage) TestFetch(ctx context.Context, testID int64) (*models.Test, error) {
	var test models.Test
	if err := s.db.WithContext(ctx).
		Preload("Questions", func(db *gorm.DB) *gorm.DB { return db.Where("is_active = TRUE").Order("position") }).
		Preload("Questions.Options", func(db *gorm.DB) *gorm.DB { return db.Order("position") }).
		First(&test, testID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrTestNotFound
	} else if err != nil {
		return nil, fmt.Errorf("fetch test: %w", err)
	}
	return &test, nil
}

func (s *TestStorage) TestsList(ctx context.Context, testType string) ([]models.Test, error) {
	var tests []models.Test
	query := s.db.WithContext(ctx).
		Select("tests.*, (SELECT COUNT(*) FROM test_questions WHERE test_questions.test_id = tests.id AND test_questions.is_active) AS question_count").
		Order("created_at DESC, id DESC")
	if testType != "" {
		query = query.Where("test_type = ?", testType)
	}
	if err := query.Find(&tests).Error; err != nil {
		return nil, fmt.Errorf("list tests: %w", err)
	}
	return tests, nil
}

func (s *TestStorage) DeleteTest(ctx context.Context, testID int64) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var test models.Test
		if err := tx.First(&test, testID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrTestNotFound
		} else if err != nil {
			return fmt.Errorf("fetch test for delete: %w", err)
		}
		var sessions int64
		if err := tx.Model(&models.Session{}).Where("test_id = ?", testID).Count(&sessions).Error; err != nil {
			return fmt.Errorf("count test sessions: %w", err)
		}
		if sessions > 0 {
			return utils.ErrTestHasSessions
		}
		if err := tx.Delete(&test).Error; err != nil {
			return fmt.Errorf("delete test: %w", err)
		}
		return nil
	})
}

func (s *TestStorage) SetTestArchived(ctx context.Context, testID int64, archived bool) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&models.Test{}).Where("id = ?", testID).Update("archived", archived)
		if result.Error != nil {
			return fmt.Errorf("update test archive state: %w", result.Error)
		}
		if result.RowsAffected == 0 {
			return utils.ErrTestNotFound
		}
		sessionUpdates := map[string]any{"archived": archived}
		if archived {
			sessionUpdates["status"] = "closed"
		}
		if err := tx.Model(&models.Session{}).Where("test_id = ?", testID).Updates(sessionUpdates).Error; err != nil {
			return fmt.Errorf("update test sessions archive state: %w", err)
		}
		return nil
	})
}

func (s *TestStorage) SetSessionArchived(ctx context.Context, sessionID int64, archived bool) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var session models.Session
		if err := tx.First(&session, sessionID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrSessionNotFound
		} else if err != nil {
			return fmt.Errorf("fetch session for archive: %w", err)
		}
		updates := map[string]any{"archived": archived}
		if archived {
			updates["status"] = "closed"
		}
		if err := tx.Model(&session).Updates(updates).Error; err != nil {
			return fmt.Errorf("update session archive state: %w", err)
		}
		if !archived {
			if err := tx.Model(&models.Test{}).Where("id = ?", session.TestID).Update("archived", false).Error; err != nil {
				return fmt.Errorf("restore session test: %w", err)
			}
		}
		return nil
	})
}

func (s *TestStorage) TestSessionUpdate(ctx context.Context, session *models.Session) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing models.Session
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&existing, session.ID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrSessionNotFound
		} else if err != nil {
			return fmt.Errorf("fetch session for update: %w", err)
		}
		if existing.Archived && session.Status == "open" {
			return utils.ErrSessionClosed
		}
		if err := tx.Model(&existing).Updates(map[string]any{
			"results_approved": existing.ResultsApproved && existing.ShowResult && session.ShowResult,
			"mode":             session.Mode, "target_scope": session.TargetScope, "duration_minutes": session.DurationMinutes,
			"question_count": session.QuestionCount, "show_result": session.ShowResult, "status": session.Status, "opens_at": session.OpensAt, "closes_at": session.ClosesAt,
			"student_user_id": session.StudentUserID, "student_full_name": session.StudentFullName,
			"student_record_book": session.StudentRecordBook, "student_group_code": session.StudentGroupCode,
			"student_faculty": session.StudentFaculty, "student_faculty_code": session.StudentFacultyCode,
			"student_course": session.StudentCourse, "student_education_form": session.StudentEducationForm,
			"student_admission_year": session.StudentAdmissionYear,
		}).Error; err != nil {
			return fmt.Errorf("update test session: %w", err)
		}
		if err := tx.Where("session_id = ?", session.ID).Delete(&models.SessionGroup{}).Error; err != nil {
			return fmt.Errorf("replace test session audience: %w", err)
		}
		if err := tx.Where("session_id = ?", session.ID).Delete(&models.SessionStudent{}).Error; err != nil {
			return fmt.Errorf("replace test session students: %w", err)
		}
		for i := range session.Targets {
			session.Targets[i].SessionID = session.ID
			if err := tx.Create(&session.Targets[i]).Error; err != nil {
				return fmt.Errorf("save updated test session audience: %w", err)
			}
		}
		for i := range session.Students {
			session.Students[i].SessionID = session.ID
			if err := tx.Create(&session.Students[i]).Error; err != nil {
				return fmt.Errorf("save updated test session student: %w", err)
			}
		}
		if err := tx.Where("session_id = ?", session.ID).Delete(&models.SessionSectionQuota{}).Error; err != nil {
			return fmt.Errorf("replace test session section quotas: %w", err)
		}
		for i := range session.SectionQuotas {
			session.SectionQuotas[i].SessionID = session.ID
			if err := tx.Create(&session.SectionQuotas[i]).Error; err != nil {
				return fmt.Errorf("save updated test session section quota: %w", err)
			}
		}
		return nil
	})
}

func (s *TestStorage) SessionFetch(ctx context.Context, sessionID int64) (*models.Session, error) {
	var session models.Session
	if err := s.db.WithContext(ctx).Preload("Test").Preload("Targets").Preload("Students").Preload("SectionQuotas").First(&session, sessionID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrSessionNotFound
	} else if err != nil {
		return nil, fmt.Errorf("fetch test session: %w", err)
	}
	if err := applyTestSnapshot(&session); err != nil {
		return nil, err
	}
	return &session, nil
}

func (s *TestStorage) TestSessionIssue(ctx context.Context, session *models.Session) error {
	snapshot, err := json.Marshal(session.Test)
	if err != nil {
		return fmt.Errorf("serialize issued test snapshot: %w", err)
	}
	session.TestSnapshotJSON = snapshot
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		targets := session.Targets
		students := session.Students
		sectionQuotas := session.SectionQuotas
		session.Targets = nil
		session.Students = nil
		session.SectionQuotas = nil
		if err := tx.Omit(clause.Associations).Create(session).Error; err != nil {
			return fmt.Errorf("create test session: %w", err)
		}
		for i := range targets {
			targets[i].SessionID = session.ID
			if err := tx.Create(&targets[i]).Error; err != nil {
				return fmt.Errorf("add target group: %w", err)
			}
		}
		for i := range students {
			students[i].SessionID = session.ID
			if err := tx.Create(&students[i]).Error; err != nil {
				return fmt.Errorf("add target student: %w", err)
			}
		}
		for i := range sectionQuotas {
			sectionQuotas[i].SessionID = session.ID
			if err := tx.Create(&sectionQuotas[i]).Error; err != nil {
				return fmt.Errorf("save test session section quota: %w", err)
			}
		}
		session.Targets = targets
		session.Students = students
		session.SectionQuotas = sectionQuotas
		return nil
	})
}

func (s *TestStorage) TestSessionsList(ctx context.Context, testType string) ([]models.Session, error) {
	var sessions []models.Session
	query := s.db.WithContext(ctx).
		Preload("Test", func(db *gorm.DB) *gorm.DB {
			return db.Select("tests.*, (SELECT COUNT(*) FROM test_questions WHERE test_questions.test_id = tests.id AND test_questions.is_active) AS question_count")
		}).
		Preload("Targets").
		Preload("Students").
		Preload("SectionQuotas").
		Order("test_sessions.created_at DESC, test_sessions.id DESC")
	if testType != "" {
		query = query.Joins("JOIN tests ON tests.id = test_sessions.test_id").
			Where("COALESCE(test_sessions.test_snapshot_json->>'Type', tests.test_type) = ?", testType)
	}
	if err := query.Find(&sessions).Error; err != nil {
		return nil, fmt.Errorf("list test sessions: %w", err)
	}
	for i := range sessions {
		if err := applyTestSnapshot(&sessions[i]); err != nil {
			return nil, err
		}
	}
	return sessions, nil
}

func (s *TestStorage) StudentSessionsList(ctx context.Context, userID int64, profiles []models.StudentProfile) ([]models.StudentSession, error) {
	var sessions []models.Session
	if err := s.db.WithContext(ctx).
		Where("test_sessions.archived = FALSE AND ((test_sessions.status = ? AND EXISTS (SELECT 1 FROM tests WHERE tests.id = test_sessions.test_id AND tests.archived = FALSE)) OR EXISTS (SELECT 1 FROM test_attempts WHERE test_attempts.session_id = test_sessions.id AND test_attempts.user_id = ? AND test_attempts.status IN ?))", "open", userID, []string{"in_progress", "completed"}).
		Preload("Test", func(db *gorm.DB) *gorm.DB {
			return db.Select("tests.*, (SELECT COUNT(*) FROM test_questions WHERE test_questions.test_id = tests.id AND test_questions.is_active) AS question_count")
		}).
		Preload("Targets").
		Preload("Students").
		Preload("SectionQuotas").
		Order("test_sessions.created_at DESC, test_sessions.id DESC").
		Find(&sessions).Error; err != nil {
		return nil, fmt.Errorf("list assigned test sessions: %w", err)
	}
	for i := range sessions {
		if err := applyTestSnapshot(&sessions[i]); err != nil {
			return nil, err
		}
	}
	accessible := sessions[:0]
	for i := range sessions {
		session := &sessions[i]
		if _, assigned := sessionProfile(session, userID, profiles); assigned {
			accessible = append(accessible, *session)
		}
	}
	sessions = accessible
	if len(sessions) == 0 {
		return []models.StudentSession{}, nil
	}
	sessionIDs := make([]int64, 0, len(sessions))
	for i := range sessions {
		sessionIDs = append(sessionIDs, sessions[i].ID)
	}
	var attempts []models.Attempt
	if err := s.db.WithContext(ctx).Where("user_id = ? AND session_id IN ?", userID, sessionIDs).Find(&attempts).Error; err != nil {
		return nil, fmt.Errorf("list student attempts: %w", err)
	}
	attemptBySession := make(map[int64]*models.Attempt, len(attempts))
	for i := range attempts {
		attemptBySession[attempts[i].SessionID] = &attempts[i]
	}
	now := time.Now().UTC()
	result := make([]models.StudentSession, 0, len(sessions))
	for i := range sessions {
		attempt := attemptBySession[sessions[i].ID]
		if attempt != nil && attempt.Status == "in_progress" {
			deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
			if !now.Before(deadline) {
				if err := s.ExpireAttempt(ctx, attempt.ID, userID, deadline); err != nil &&
					!errors.Is(err, utils.ErrAttemptExpired) && !errors.Is(err, utils.ErrAttemptCompleted) {
					return nil, fmt.Errorf("expire timed-out student attempt: %w", err)
				}
				refreshed, err := s.AttemptFetch(ctx, attempt.ID)
				if err != nil {
					return nil, fmt.Errorf("refresh timed-out student attempt: %w", err)
				}
				attempt = refreshed
			}
		}

		if attempt != nil {
			if attempt.Status != "in_progress" && attempt.Status != "completed" {
				continue
			}
		} else {
			session := &sessions[i]
			if session.Status != "open" ||
				session.OpensAt != nil && now.Before(*session.OpensAt) ||
				session.ClosesAt != nil && !now.Before(*session.ClosesAt) {
				continue
			}
		}
		result = append(result, models.StudentSession{Session: sessions[i], Attempt: attempt})
	}
	return result, nil
}

func (s *TestStorage) AttemptStart(ctx context.Context, sessionID, userID int64, profiles []models.StudentProfile, startedAt time.Time) (*models.Attempt, error) {
	var attempt models.Attempt
	attemptExpired := false
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var session models.Session
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Preload("Test").
			Preload("Test.Questions", func(db *gorm.DB) *gorm.DB { return db.Where("is_active = TRUE").Order("position") }).
			Preload("Test.Questions.Options", func(db *gorm.DB) *gorm.DB { return db.Order("position") }).
			Preload("Targets").
			Preload("Students").
			Preload("SectionQuotas").
			First(&session, sessionID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrSessionNotFound
		} else if err != nil {
			return fmt.Errorf("fetch session to start attempt: %w", err)
		}
		if err := applyTestSnapshot(&session); err != nil {
			return err
		}
		profile, assigned := sessionProfile(&session, userID, profiles)
		if !assigned {
			return utils.ErrSessionNotAssigned
		}
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Preload("Answers").Where("session_id = ? AND user_id = ?", sessionID, userID).First(&attempt).Error
		if err == nil {
			switch attempt.Status {
			case "in_progress":
				deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
				if !startedAt.Before(deadline) {
					attemptExpired = true
					attempt.Session = session
					return nil
				}
				attempt.Session = session
				attempt.Session.Test.Questions = questionsInAttemptOrder(session.Test.Questions, attempt.QuestionIDs)
				return nil
			case "completed":
				return utils.ErrAttemptCompleted
			case "expired":
				return utils.ErrAttemptExpired
			}
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return fmt.Errorf("find existing attempt: %w", err)
		}
		if session.Archived || session.Status != "open" {
			return utils.ErrSessionClosed
		}
		if session.OpensAt != nil && startedAt.Before(*session.OpensAt) {
			return utils.ErrSessionNotOpen
		}
		if session.ClosesAt != nil && !startedAt.Before(*session.ClosesAt) {
			return utils.ErrSessionClosed
		}
		attempt = models.Attempt{
			SessionID: sessionID, UserID: userID, GroupCode: strings.TrimSpace(profile.GroupCode), DurationMinutes: session.DurationMinutes,
			Status: "in_progress", StartedAt: startedAt, RulesAcceptedAt: startedAt, Session: session,
			QuestionIDs: randomizedQuestionIDs(session.Test.Questions, session.QuestionCount, session.SectionQuotas),
		}
		if err := tx.Omit(clause.Associations).Create(&attempt).Error; err != nil {
			return fmt.Errorf("create test attempt: %w", err)
		}
		attempt.Session.Test.Questions = questionsInAttemptOrder(session.Test.Questions, attempt.QuestionIDs)
		return nil
	})
	if err != nil {
		return nil, err
	}
	if attemptExpired {
		deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
		if err := s.ExpireAttempt(ctx, attempt.ID, userID, deadline); err != nil && !errors.Is(err, utils.ErrAttemptCompleted) {
			return nil, err
		}
		return nil, utils.ErrAttemptExpired
	}
	return &attempt, nil
}

func randomizedQuestionIDs(questions []models.Question, count int32, quotas []models.SessionSectionQuota) []int64 {
	if len(questions) == 0 {
		return []int64{}
	}
	if len(quotas) > 0 {
		ids := make([]int64, 0, count)
		for _, quota := range quotas {
			sectionKey := strings.ToLower(strings.TrimSpace(quota.Section))
			candidates := make([]models.Question, 0)
			for i := range questions {
				if strings.ToLower(strings.TrimSpace(questions[i].Section)) == sectionKey {
					candidates = append(candidates, questions[i])
				}
			}
			limit := int(quota.QuestionCount)
			if limit > len(candidates) {
				limit = len(candidates)
			}
			for _, index := range rand.Perm(len(candidates))[:limit] {
				ids = append(ids, candidates[index].ID)
			}
		}
		permutation := rand.Perm(len(ids))
		shuffled := make([]int64, len(ids))
		for i, index := range permutation {
			shuffled[i] = ids[index]
		}
		return shuffled
	}
	limit := int(count)
	if limit < 1 || limit > len(questions) {
		limit = len(questions)
	}
	permutation := rand.Perm(len(questions))
	ids := make([]int64, 0, limit)
	for _, index := range permutation[:limit] {
		ids = append(ids, questions[index].ID)
	}
	return ids
}

func questionsInAttemptOrder(questions []models.Question, ids []int64) []models.Question {
	if len(ids) == 0 {
		return questions
	}
	byID := make(map[int64]models.Question, len(questions))
	for _, question := range questions {
		byID[question.ID] = question
	}
	ordered := make([]models.Question, 0, len(ids))
	for _, id := range ids {
		question, exists := byID[id]
		if !exists {
			return questions
		}
		ordered = append(ordered, question)
	}
	return ordered
}

func (s *TestStorage) AttemptFetch(ctx context.Context, attemptID int64) (*models.Attempt, error) {
	var attempt models.Attempt
	if err := s.db.WithContext(ctx).
		Preload("Session").
		Preload("Session.Test").
		Preload("Session.Test.Questions", func(db *gorm.DB) *gorm.DB { return db.Where("is_active = TRUE").Order("position") }).
		Preload("Session.Test.Questions.Options", func(db *gorm.DB) *gorm.DB { return db.Order("position") }).
		Preload("Answers").
		First(&attempt, attemptID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrAttemptNotFound
	} else if err != nil {
		return nil, fmt.Errorf("fetch test attempt: %w", err)
	}
	if err := applyTestSnapshot(&attempt.Session); err != nil {
		return nil, err
	}
	attempt.Session.Test.Questions = questionsInAttemptOrder(attempt.Session.Test.Questions, attempt.QuestionIDs)
	return &attempt, nil
}

func lockAssignment(tx *gorm.DB, attemptID, userID int64, profiles []models.StudentProfile) error {
	var session models.Session
	sessionID := tx.Model(&models.Attempt{}).Select("session_id").Where("id = ? AND user_id = ?", attemptID, userID)
	err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
		Preload("Students").Preload("Targets").Preload("Test").
		Where("id = (?)", sessionID).First(&session).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return utils.ErrAttemptNotFound
	}
	if err != nil {
		return fmt.Errorf("check test assignment: %w", err)
	}
	if err := applyTestSnapshot(&session); err != nil {
		return err
	}
	if _, assigned := sessionProfile(&session, userID, profiles); !assigned {
		return utils.ErrSessionNotAssigned
	}
	return nil
}

func (s *TestStorage) SaveAttemptQuestionAnswers(ctx context.Context, attemptID, userID, questionID int64, answers []models.Answer, profiles []models.StudentProfile) error {
	attemptExpired := false
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockAssignment(tx, attemptID, userID, profiles); err != nil {
			return err
		}
		var attempt models.Attempt
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&attempt, attemptID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrAttemptNotFound
		} else if err != nil {
			return fmt.Errorf("lock test attempt before saving answer: %w", err)
		}
		if attempt.UserID != userID {
			return utils.ErrPermissionDenied
		}
		if attempt.Status == "completed" {
			return utils.ErrAttemptCompleted
		}
		if attempt.Status == "expired" {
			return utils.ErrAttemptExpired
		}
		now := time.Now().UTC()
		deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
		if !now.Before(deadline) {
			attemptExpired = true
			return nil
		}
		if err := tx.Where("attempt_id = ? AND question_id = ?", attemptID, questionID).Delete(&models.Answer{}).Error; err != nil {
			return fmt.Errorf("replace saved answers for question: %w", err)
		}
		for i := range answers {
			answers[i].AttemptID = attemptID
			answers[i].CreatedAt = now
		}
		if len(answers) > 0 {
			if err := tx.Create(&answers).Error; err != nil {
				return fmt.Errorf("save in-progress test answers: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if attemptExpired {
		if err := s.ExpireAttempt(ctx, attemptID, userID, time.Now().UTC()); err != nil && !errors.Is(err, utils.ErrAttemptCompleted) {
			return err
		}
		return utils.ErrAttemptExpired
	}
	return nil
}

func (s *TestStorage) CompleteAttempt(ctx context.Context, attemptID, userID int64, profiles []models.StudentProfile, submitted []models.Answer, autoSubmitted bool) (*models.Attempt, error) {
	return s.completeAttempt(ctx, attemptID, userID, profiles, submitted, autoSubmitted, time.Time{})
}

func (s *TestStorage) completeAttempt(ctx context.Context, attemptID, userID int64, profiles []models.StudentProfile, submitted []models.Answer, autoSubmitted bool, completedAt time.Time) (*models.Attempt, error) {
	var result models.Attempt
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if completedAt.IsZero() {
			if err := lockAssignment(tx, attemptID, userID, profiles); err != nil {
				return err
			}
		}
		var attempt models.Attempt
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Preload("Session").Preload("Session.Test").
			Preload("Session.Test.Questions", func(db *gorm.DB) *gorm.DB { return db.Where("is_active = TRUE").Order("position") }).
			Preload("Session.Test.Questions.Options", func(db *gorm.DB) *gorm.DB { return db.Order("position") }).
			Preload("Answers").
			First(&attempt, attemptID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrAttemptNotFound
		} else if err != nil {
			return fmt.Errorf("lock test attempt: %w", err)
		}
		if attempt.UserID != userID {
			return utils.ErrPermissionDenied
		}
		if err := applyTestSnapshot(&attempt.Session); err != nil {
			return err
		}
		if attempt.Status == "completed" {
			result = attempt
			return nil
		}
		if attempt.Status != "in_progress" {
			return utils.ErrAttemptExpired
		}
		deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
		if completedAt.IsZero() {
			completedAt = time.Now().UTC()
		}
		deadlineReached := !completedAt.Before(deadline)
		if autoSubmitted && !deadlineReached && attempt.Session.Test.Type != "current" {
			return utils.ErrAttemptTimeRemaining
		}
		if deadlineReached {
			autoSubmitted = true
			completedAt = deadline
		}
		attempt.Session.Test.Questions = questionsInAttemptOrder(attempt.Session.Test.Questions, attempt.QuestionIDs)
		questions := make(map[int64]models.Question, len(attempt.Session.Test.Questions))
		for _, question := range attempt.Session.Test.Questions {
			questions[question.ID] = question
		}
		replaceAnswers := !autoSubmitted && len(submitted) > 0
		if replaceAnswers {
			attempt.Answers = submitted
		}
		selectedByQuestion := make(map[int64]map[int64]struct{}, len(attempt.Answers))
		for _, answer := range attempt.Answers {
			question, ok := questions[answer.QuestionID]
			if !ok {
				return utils.ErrInvalidAnswer
			}
			optionFound := false
			for _, option := range question.Options {
				if option.ID == answer.OptionID {
					optionFound = true
					break
				}
			}
			if !optionFound {
				return utils.ErrInvalidAnswer
			}
			if selectedByQuestion[answer.QuestionID] == nil {
				selectedByQuestion[answer.QuestionID] = make(map[int64]struct{})
			}
			if _, duplicate := selectedByQuestion[answer.QuestionID][answer.OptionID]; duplicate {
				return utils.ErrInvalidAnswer
			}
			if attempt.Session.Test.Type == "exam" && (attempt.Session.Test.ExamKind == "gia" || attempt.Session.Test.ExamKind == "pre_exam") && len(selectedByQuestion[answer.QuestionID]) > 0 {
				return utils.ErrInvalidAnswer
			}
			selectedByQuestion[answer.QuestionID][answer.OptionID] = struct{}{}
		}
		if !autoSubmitted {
			for _, questionID := range attempt.QuestionIDs {
				if len(selectedByQuestion[questionID]) == 0 {
					return utils.ErrUnansweredQuestions
				}
			}
		}
		if replaceAnswers {
			if err := tx.Where("attempt_id = ?", attemptID).Delete(&models.Answer{}).Error; err != nil {
				return fmt.Errorf("replace final test answers: %w", err)
			}
			for i := range attempt.Answers {
				attempt.Answers[i].AttemptID = attemptID
				attempt.Answers[i].CreatedAt = completedAt
			}
			if err := tx.Create(&attempt.Answers).Error; err != nil {
				return fmt.Errorf("store final test answers: %w", err)
			}
		}
		var correctCount int32
		for questionID, question := range questions {
			selectedOptions := selectedByQuestion[questionID]
			correctOptions := make(map[int64]struct{})
			for _, option := range question.Options {
				if option.IsCorrect {
					correctOptions[option.ID] = struct{}{}
				}
			}
			if len(correctOptions) == 0 || len(selectedOptions) != len(correctOptions) {
				continue
			}
			allCorrectSelected := true
			for optionID := range correctOptions {
				if _, selected := selectedOptions[optionID]; !selected {
					allCorrectSelected = false
					break
				}
			}
			if allCorrectSelected {
				correctCount++
			}
		}
		totalCount := int32(len(attempt.QuestionIDs))
		scorePercent := 0.0
		if totalCount > 0 {
			scorePercent = float64(correctCount) * 100 / float64(totalCount)
		}
		attempt.Status = "completed"
		attempt.CompletedAt = &completedAt
		attempt.CorrectCount = correctCount
		attempt.TotalCount = totalCount
		attempt.ScorePercent = scorePercent
		if err := tx.Model(&attempt).Updates(map[string]any{
			"status": attempt.Status, "completed_at": completedAt,
			"correct_count": correctCount, "total_count": totalCount, "score_percent": scorePercent,
		}).Error; err != nil {
			return fmt.Errorf("complete test attempt: %w", err)
		}
		result = attempt
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

func (s *TestStorage) ExpireAttempt(ctx context.Context, attemptID, userID int64, expiredAt time.Time) error {
	attempt, err := s.AttemptFetch(ctx, attemptID)
	if err != nil {
		return err
	}
	if attempt.UserID != userID {
		return utils.ErrPermissionDenied
	}
	deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
	if expiredAt.Before(deadline) {
		return utils.ErrAttemptTimeRemaining
	}
	_, err = s.completeAttempt(ctx, attemptID, userID, nil, nil, true, deadline)
	if errors.Is(err, utils.ErrAttemptExpired) || errors.Is(err, utils.ErrAttemptCompleted) {
		return nil
	}
	return err
}

func (s *TestStorage) SessionTestFetch(ctx context.Context, sessionID int64) (*models.Test, error) {
	var session models.Session
	if err := s.db.WithContext(ctx).Preload("Test").First(&session, sessionID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrSessionNotFound
	} else if err != nil {
		return nil, fmt.Errorf("fetch test for session authorization: %w", err)
	}
	if err := applyTestSnapshot(&session); err != nil {
		return nil, err
	}
	return &session.Test, nil
}

func applyTestSnapshot(session *models.Session) error {
	if len(session.TestSnapshotJSON) == 0 || string(session.TestSnapshotJSON) == "{}" {
		return nil
	}
	var snapshot models.Test
	if err := json.Unmarshal(session.TestSnapshotJSON, &snapshot); err != nil {
		return fmt.Errorf("decode issued test snapshot for session %d: %w", session.ID, err)
	}
	if snapshot.ID == 0 || snapshot.ID != session.TestID {
		return fmt.Errorf("issued test snapshot for session %d does not match test %d", session.ID, session.TestID)
	}
	session.Test = snapshot
	return nil
}

func (s *TestStorage) ResetCompletedAttempt(ctx context.Context, sessionID, userID int64) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var attempt models.Attempt
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("session_id = ? AND user_id = ?", sessionID, userID).First(&attempt).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrAttemptNotFound
		} else if err != nil {
			return fmt.Errorf("fetch attempt to reset: %w", err)
		}
		if attempt.Status != "completed" {
			return utils.ErrAttemptNotCompleted
		}
		if err := tx.Delete(&attempt).Error; err != nil {
			return fmt.Errorf("delete completed attempt: %w", err)
		}
		return nil
	})
}

func (s *TestStorage) SessionStatistics(ctx context.Context, sessionID int64) (*models.SessionStatistics, error) {
	var session models.Session
	if err := s.db.WithContext(ctx).
		Preload("Test").
		Preload("Test.Questions", func(db *gorm.DB) *gorm.DB { return db.Where("is_active = TRUE") }).
		Preload("Targets").
		Preload("Students").
		Preload("SectionQuotas").
		First(&session, sessionID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, utils.ErrSessionNotFound
	} else if err != nil {
		return nil, fmt.Errorf("fetch session statistics: %w", err)
	}
	if err := applyTestSnapshot(&session); err != nil {
		return nil, err
	}
	var attempts []models.Attempt
	if err := s.db.WithContext(ctx).Where("session_id = ?", sessionID).Order("started_at, id").Find(&attempts).Error; err != nil {
		return nil, fmt.Errorf("list session attempts: %w", err)
	}
	now := time.Now().UTC()
	for i := range attempts {
		attempt := &attempts[i]
		if attempt.Status != "in_progress" {
			continue
		}
		deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
		if now.Before(deadline) {
			continue
		}
		if err := s.ExpireAttempt(ctx, attempt.ID, attempt.UserID, now); err != nil {
			return nil, fmt.Errorf("complete overdue attempt %d for session statistics: %w", attempt.ID, err)
		}
	}
	if err := s.db.WithContext(ctx).Where("session_id = ?", sessionID).Order("started_at, id").Find(&attempts).Error; err != nil {
		return nil, fmt.Errorf("refresh session attempts after deadline processing: %w", err)
	}
	return &models.SessionStatistics{Session: session, Attempts: attempts}, nil
}

func sessionProfile(session *models.Session, userID int64, profiles []models.StudentProfile) (models.StudentProfile, bool) {
	for _, profile := range profiles {
		if profile.UserID != userID {
			continue
		}
		if session.TargetScope == "student" {
			if session.StudentUserID == userID && session.StudentRecordBook == profile.RecordBook {
				return profile, true
			}
			for _, student := range session.Students {
				if student.UserID == userID && student.RecordBook == profile.RecordBook {
					return profile, true
				}
			}
			continue
		}
		if session.Test.FacultyCode != 0 && session.Test.FacultyCode != profile.FacultyCode ||
			session.Test.Course != 0 && session.Test.Course != profile.Course {
			continue
		}
		switch session.TargetScope {
		case "course":
			return profile, true
		case "groups":
			for _, target := range session.Targets {
				if strings.EqualFold(strings.TrimSpace(target.GroupCode), strings.TrimSpace(profile.GroupCode)) {
					return profile, true
				}
			}
		}
	}
	return models.StudentProfile{}, false
}

func (s *TestStorage) SessionClose(ctx context.Context, sessionID int64) error {
	result := s.db.WithContext(ctx).Model(&models.Session{}).Where("id = ?", sessionID).Update("status", "closed")
	if result.Error != nil {
		return fmt.Errorf("close test session: %w", result.Error)
	}
	if result.RowsAffected == 0 {
		return utils.ErrSessionNotFound
	}
	return nil
}

func (s *TestStorage) ApproveSessionResults(ctx context.Context, sessionID int64) error {
	result := s.db.WithContext(ctx).Model(&models.Session{}).Where("id = ? AND show_result", sessionID).Update("results_approved", true)
	if result.Error != nil {
		return fmt.Errorf("approve test session results: %w", result.Error)
	}
	if result.RowsAffected == 0 {
		return utils.ErrInvalidTest
	}
	return nil
}
