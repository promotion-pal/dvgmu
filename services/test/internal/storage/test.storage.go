package storage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"strings"
	"time"

	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/utils"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type TestStorage struct {
	db     *gorm.DB
	stores map[string]*TestStorage
}

func NewTestStorage(db *gorm.DB) *TestStorage {
	return &TestStorage{db: db}
}

func (s *TestStorage) CreateTest(ctx context.Context, test *models.Test) error {
	if s.stores != nil {
		target, err := s.storeForType(test.Type)
		if err != nil {
			return err
		}
		return target.CreateTest(ctx, test)
	}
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

func (s *TestStorage) SaveTestStructure(ctx context.Context, testID int64, quotas []models.SectionQuestionQuota) error {
	if s.stores != nil {
		target, err := s.storeForID(ctx, "test", testID)
		if err != nil {
			return err
		}
		return target.SaveTestStructure(ctx, testID, quotas)
	}
	data, err := json.Marshal(quotas)
	if err != nil {
		return fmt.Errorf("encode test structure: %w", err)
	}
	result := s.db.WithContext(ctx).Model(&models.Test{}).Where("id = ? AND test_type IN ? AND variant_source_test_id = 0 AND archived = FALSE", testID, []string{"current", "exam", "pre_exam", "gia"}).Updates(map[string]any{"section_quotas": gorm.Expr("?::jsonb", string(data)), "updated_at": time.Now().UTC()})
	if result.Error != nil {
		return fmt.Errorf("save test structure: %w", result.Error)
	}
	if result.RowsAffected == 0 {
		return utils.ErrInvalidTest
	}
	return nil
}

func (s *TestStorage) UpdateTest(ctx context.Context, test *models.Test) error {
	if s.stores != nil {
		target, err := s.storeForID(ctx, "test", test.ID)
		if err != nil {
			return err
		}
		return target.UpdateTest(ctx, test)
	}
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
		// Keep the saved structure when the edited bank can still satisfy it.
		// Issued sessions retain their own snapshots.
		if len(current.SectionQuotas) > 0 && !testStructureStillValid(test.Questions, current.SectionQuotas) {
			if err := tx.Model(&current).Update("section_quotas", gorm.Expr("'[]'::jsonb")).Error; err != nil {
				return fmt.Errorf("clear invalid test structure: %w", err)
			}
		}
		if err := tx.Model(&current).Updates(map[string]any{
			"title": test.Title, "subject": test.Subject, "discipline": test.Discipline, "faculty_code": test.FacultyCode, "course": test.Course,
			"teaching_sector_ids":    gorm.Expr("?::jsonb", string(sectorIDsJSON)),
			"excellent_from_percent": test.ExcellentFromPercent, "good_from_percent": test.GoodFromPercent, "satisfactory_from_percent": test.SatisfactoryFromPercent,
			"test_type":  test.Type,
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

func testStructureStillValid(questions []models.Question, quotas []models.SectionQuestionQuota) bool {
	available := make(map[string]int32, len(questions))
	for _, question := range questions {
		available[strings.ToLower(strings.TrimSpace(question.Section))]++
	}
	seen := make(map[string]bool, len(quotas))
	for _, quota := range quotas {
		section := strings.ToLower(strings.TrimSpace(quota.Section))
		if section == "" || seen[section] || quota.QuestionCount < 1 || quota.QuestionCount > available[section] {
			return false
		}
		seen[section] = true
	}
	return len(quotas) > 0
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "test", testID)
		if err != nil {
			return nil, err
		}
		return target.TestFetch(ctx, testID)
	}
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
	if s.stores != nil {
		if testType == "" {
			return s.listAllTestsList(ctx)
		}
		target, err := s.storeForType(testType)
		if err != nil {
			return nil, err
		}
		return target.TestsList(ctx, testType)
	}
	var tests []models.Test
	query := s.db.WithContext(ctx).
		Select("tests.*, (SELECT COUNT(*) FROM test_questions WHERE test_questions.test_id = tests.id AND test_questions.is_active = TRUE) AS question_count").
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "test", testID)
		if err != nil {
			return err
		}
		return target.DeleteTest(ctx, testID)
	}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "test", testID)
		if err != nil {
			return err
		}
		return target.SetTestArchived(ctx, testID, archived)
	}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return err
		}
		return target.SetSessionArchived(ctx, sessionID, archived)
	}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", session.ID)
		if err != nil {
			return err
		}
		return target.TestSessionUpdate(ctx, session)
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing models.Session
		if err := tx.First(&existing, session.ID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return utils.ErrSessionNotFound
		} else if err != nil {
			return fmt.Errorf("fetch session for update: %w", err)
		}
		if err := tx.Model(&existing).Updates(map[string]any{
			"mode": session.Mode, "target_scope": session.TargetScope, "duration_minutes": session.DurationMinutes,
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return nil, err
		}
		return target.SessionFetch(ctx, sessionID)
	}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "test", session.TestID)
		if err != nil {
			return err
		}
		return target.TestSessionIssue(ctx, session)
	}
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
	if s.stores != nil {
		if testType == "" {
			return s.listAllTestSessionsList(ctx)
		}
		target, err := s.storeForType(testType)
		if err != nil {
			return nil, err
		}
		return target.TestSessionsList(ctx, testType)
	}
	var sessions []models.Session
	query := s.db.WithContext(ctx).
		Preload("Test", func(db *gorm.DB) *gorm.DB {
			return db.Select("tests.*, (SELECT COUNT(*) FROM test_questions WHERE test_questions.test_id = tests.id AND test_questions.is_active = TRUE) AS question_count")
		}).
		Preload("Targets").
		Preload("Students").
		Preload("SectionQuotas").
		Order("created_at DESC, id DESC")
	if testType != "" {
		query = query.Joins("JOIN tests ON tests.id = test_sessions.test_id").Where("tests.test_type = ?", testType)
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

func (s *TestStorage) StudentSessionsList(ctx context.Context, userID int64, groupCode string, facultyCode, course int32) ([]models.StudentSession, error) {
	if s.stores != nil {
		return s.listStudentSessions(ctx, userID, groupCode, facultyCode, course)
	}
	return s.studentSessionsList(ctx, userID, groupCode, facultyCode, course, "")
}

func (s *TestStorage) studentSessionsList(ctx context.Context, userID int64, groupCode string, facultyCode, course int32, kind string) ([]models.StudentSession, error) {
	var sessions []models.Session
	query := s.db.WithContext(ctx)
	if kind != "" {
		query = query.Joins("JOIN tests ON tests.id = test_sessions.test_id").Where("tests.test_type = ?", kind)
	}
	if err := query.
		Where("test_sessions.archived = FALSE AND ((test_sessions.status = ? AND EXISTS (SELECT 1 FROM tests WHERE tests.id = test_sessions.test_id AND tests.archived = FALSE)) OR EXISTS (SELECT 1 FROM test_attempts WHERE test_attempts.session_id = test_sessions.id AND test_attempts.user_id = ? AND test_attempts.status IN ?))", "open", userID, []string{"in_progress", "completed"}).
		Preload("Test", func(db *gorm.DB) *gorm.DB {
			return db.Select("tests.*, (SELECT COUNT(*) FROM test_questions WHERE test_questions.test_id = tests.id AND test_questions.is_active = TRUE) AS question_count")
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
		if session.TargetScope != "student" &&
			(session.Test.FacultyCode != 0 && session.Test.FacultyCode != facultyCode ||
				session.Test.Course != 0 && session.Test.Course != course) {
			continue
		}
		groupAllowed := session.TargetScope == "groups" && sessionStudentAssigned(session, userID)
		if session.TargetScope == "groups" {
			for _, target := range session.Targets {
				if strings.EqualFold(strings.TrimSpace(target.GroupCode), strings.TrimSpace(groupCode)) {
					groupAllowed = true
					break
				}
			}
		} else if session.TargetScope == "course" {
			groupAllowed = true
		} else if session.TargetScope == "student" {
			groupAllowed = sessionStudentAssigned(session, userID)
		}
		if groupAllowed {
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

func (s *TestStorage) AttemptStart(ctx context.Context, sessionID, userID int64, groupCode string, facultyCode, course int32, startedAt time.Time) (*models.Attempt, error) {
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return nil, err
		}
		return target.AttemptStart(ctx, sessionID, userID, groupCode, facultyCode, course, startedAt)
	}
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
		if session.TargetScope != "student" &&
			(session.Test.FacultyCode != 0 && session.Test.FacultyCode != facultyCode ||
				session.Test.Course != 0 && session.Test.Course != course) {
			return utils.ErrSessionNotAssigned
		}
		assigned := session.TargetScope == "course"
		if session.TargetScope == "student" {
			assigned = sessionStudentAssigned(&session, userID)
		}
		if session.TargetScope == "groups" {
			assigned = sessionStudentAssigned(&session, userID)
			for _, target := range session.Targets {
				if strings.EqualFold(strings.TrimSpace(target.GroupCode), strings.TrimSpace(groupCode)) {
					assigned = true
					break
				}
			}
		}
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
				attempt.Session.Test.Questions = QuestionsInAttemptOrder(session.Test.Questions, attempt.QuestionIDs)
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
		if session.Status != "open" {
			return utils.ErrSessionClosed
		}
		if session.OpensAt != nil && startedAt.Before(*session.OpensAt) {
			return utils.ErrSessionNotOpen
		}
		if session.ClosesAt != nil && !startedAt.Before(*session.ClosesAt) {
			return utils.ErrSessionClosed
		}
		questions := session.Test.Questions
		if len(session.Test.SessionVariantIDs) > 1 {
			variantID := session.Test.SessionVariantIDs[rand.Intn(len(session.Test.SessionVariantIDs))]
			questions = make([]models.Question, 0, session.QuestionCount)
			for _, question := range session.Test.Questions {
				if question.TestID == variantID {
					questions = append(questions, question)
				}
			}
			if len(questions) != int(session.QuestionCount) {
				return utils.ErrInvalidTest
			}
		}
		questionIDs := RandomizedQuestionIDs(questions, session.QuestionCount, session.SectionQuotas)
		if (session.Test.Type == "gia" && session.Test.VariantSourceTestID > 0) || (len(session.Test.SectionQuotas) > 0 && len(session.SectionQuotas) > 0 && !session.RandomPerStudent) {
			questionIDs = shuffledQuestionIDs(questions)
		}
		attempt = models.Attempt{
			SessionID: sessionID, UserID: userID, GroupCode: strings.TrimSpace(groupCode), DurationMinutes: session.DurationMinutes,
			Status: "in_progress", StartedAt: startedAt, RulesAcceptedAt: startedAt, Session: session,
			QuestionIDs: questionIDs,
		}
		if err := tx.Omit(clause.Associations).Create(&attempt).Error; err != nil {
			return fmt.Errorf("create test attempt: %w", err)
		}
		attempt.Session.Test.Questions = QuestionsInAttemptOrder(session.Test.Questions, attempt.QuestionIDs)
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

func shuffledQuestionIDs(questions []models.Question) []int64 {
	ids := make([]int64, 0, len(questions))
	for _, question := range questions {
		ids = append(ids, question.ID)
	}
	rand.Shuffle(len(ids), func(i, j int) {
		ids[i], ids[j] = ids[j], ids[i]
	})
	return ids
}

func RandomizedQuestionIDs(questions []models.Question, count int32, quotas []models.SessionSectionQuota) []int64 {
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

func QuestionsInAttemptOrder(questions []models.Question, ids []int64) []models.Question {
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "attempt", attemptID)
		if err != nil {
			return nil, err
		}
		return target.AttemptFetch(ctx, attemptID)
	}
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
	attempt.Session.Test.Questions = QuestionsInAttemptOrder(attempt.Session.Test.Questions, attempt.QuestionIDs)
	return &attempt, nil
}

func (s *TestStorage) SaveAttemptQuestionAnswers(ctx context.Context, attemptID, userID, questionID int64, answers []models.Answer) error {
	if s.stores != nil {
		target, err := s.storeForID(ctx, "attempt", attemptID)
		if err != nil {
			return err
		}
		return target.SaveAttemptQuestionAnswers(ctx, attemptID, userID, questionID, answers)
	}
	attemptExpired := false
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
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

// Browser screenshot signals are advisory and cannot verify OS-level captures.
func validateAutomaticSubmission(testType string, autoSubmitted, screenshotDetected, deadlineReached bool) error {
	if screenshotDetected && !autoSubmitted {
		return utils.ErrInvalidAnswer
	}
	if autoSubmitted && !deadlineReached && testType != "current" && !screenshotDetected {
		return utils.ErrAttemptTimeRemaining
	}
	return nil
}

func (s *TestStorage) CompleteAttempt(ctx context.Context, attemptID, userID int64, completedAt time.Time, autoSubmitted, screenshotDetected bool) (*models.Attempt, error) {
	if s.stores != nil {
		target, err := s.storeForID(ctx, "attempt", attemptID)
		if err != nil {
			return nil, err
		}
		return target.CompleteAttempt(ctx, attemptID, userID, completedAt, autoSubmitted, screenshotDetected)
	}
	var result models.Attempt
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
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
		if attempt.Status == "completed" {
			result = attempt
			return nil
		}
		if attempt.Status != "in_progress" {
			return utils.ErrAttemptExpired
		}
		if err := applyTestSnapshot(&attempt.Session); err != nil {
			return err
		}
		deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
		if completedAt.IsZero() {
			completedAt = time.Now().UTC()
		}
		deadlineReached := !completedAt.Before(deadline)
		if err := validateAutomaticSubmission(attempt.Session.Test.Type, autoSubmitted, screenshotDetected, deadlineReached); err != nil {
			return err
		}
		if deadlineReached {
			autoSubmitted = true
			completedAt = deadline
		}
		attempt.Session.Test.Questions = QuestionsInAttemptOrder(attempt.Session.Test.Questions, attempt.QuestionIDs)
		questions := make(map[int64]models.Question, len(attempt.Session.Test.Questions))
		for _, question := range attempt.Session.Test.Questions {
			questions[question.ID] = question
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
			if (attempt.Session.Test.Type == "gia" || attempt.Session.Test.Type == "pre_exam" || attempt.Session.Test.Type == "exam") && len(selectedByQuestion[answer.QuestionID]) > 0 {
				if _, duplicate := selectedByQuestion[answer.QuestionID][answer.OptionID]; !duplicate {
					return utils.ErrInvalidAnswer
				}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "attempt", attemptID)
		if err != nil {
			return err
		}
		return target.ExpireAttempt(ctx, attemptID, userID, expiredAt)
	}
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
	_, err = s.CompleteAttempt(ctx, attemptID, userID, deadline, true, false)
	if errors.Is(err, utils.ErrAttemptExpired) || errors.Is(err, utils.ErrAttemptCompleted) {
		return nil
	}
	return err
}

func (s *TestStorage) SessionTestFetch(ctx context.Context, sessionID int64) (*models.Test, error) {
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return nil, err
		}
		return target.SessionTestFetch(ctx, sessionID)
	}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return err
		}
		return target.ResetCompletedAttempt(ctx, sessionID, userID)
	}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return nil, err
		}
		return target.SessionStatistics(ctx, sessionID)
	}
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
	if err := s.db.WithContext(ctx).Preload("Answers").Where("session_id = ?", sessionID).Order("started_at, id").Find(&attempts).Error; err != nil {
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
	if err := s.db.WithContext(ctx).Preload("Answers").Where("session_id = ?", sessionID).Order("started_at, id").Find(&attempts).Error; err != nil {
		return nil, fmt.Errorf("refresh session attempts after deadline processing: %w", err)
	}
	return &models.SessionStatistics{Session: session, Attempts: attempts}, nil
}

func sessionStudentAssigned(session *models.Session, userID int64) bool {
	if session.StudentUserID == userID {
		return true
	}
	for i := range session.Students {
		if session.Students[i].UserID == userID {
			return true
		}
	}
	return false
}

func (s *TestStorage) SessionClose(ctx context.Context, sessionID int64) error {
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return err
		}
		return target.SessionClose(ctx, sessionID)
	}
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
	if s.stores != nil {
		target, err := s.storeForID(ctx, "session", sessionID)
		if err != nil {
			return err
		}
		return target.ApproveSessionResults(ctx, sessionID)
	}
	result := s.db.WithContext(ctx).Model(&models.Session{}).Where("id = ?", sessionID).Update("results_approved", true)
	if result.Error != nil {
		return fmt.Errorf("approve test session results: %w", result.Error)
	}
	if result.RowsAffected == 0 {
		return utils.ErrSessionNotFound
	}
	return nil
}

// GiaResultHistory loads completed attempts for the same degree program and
// discipline. The caller filters each student's results against their own
// current completion time.
func (s *TestStorage) GiaResultHistory(ctx context.Context, sessionID int64, test models.Test, userIDs []int64, before time.Time) ([]models.GiaResultHistory, error) {
	if s.stores != nil {
		target, err := s.storeForType("gia")
		if err != nil {
			return nil, err
		}
		return target.GiaResultHistory(ctx, sessionID, test, userIDs, before)
	}
	if len(userIDs) == 0 || before.IsZero() || test.FacultyCode <= 0 {
		return nil, nil
	}
	query := s.db.WithContext(ctx).Table("test_attempts AS a").
		Select("a.user_id, COALESCE(a.completed_at, a.started_at) AS result_at, a.correct_count, a.total_count, a.score_percent").
		Joins("JOIN test_sessions AS s ON s.id = a.session_id").
		Joins("JOIN tests AS t ON t.id = s.test_id").
		Where("a.user_id IN ? AND a.status = ? AND s.id <> ? AND t.test_type = ? AND t.faculty_code = ? AND COALESCE(a.completed_at, a.started_at) < ?", userIDs, "completed", sessionID, "gia", test.FacultyCode, before)
	discipline := strings.ToLower(strings.TrimSpace(test.Discipline))
	subject := strings.ToLower(strings.TrimSpace(test.Subject))
	if discipline != "" && discipline != "unspecified" {
		query = query.Where("LOWER(BTRIM(t.discipline)) = ?", discipline)
	} else if subject != "" {
		query = query.Where("LOWER(BTRIM(t.subject)) = ?", subject)
	} else {
		// Without a stable subject, do not mix unrelated GIA results.
		return nil, nil
	}
	var results []models.GiaResultHistory
	if err := query.Order("result_at ASC, a.id ASC").Scan(&results).Error; err != nil {
		return nil, fmt.Errorf("query GIA result history: %w", err)
	}
	return results, nil
}
