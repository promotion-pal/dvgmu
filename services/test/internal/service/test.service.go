package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/storage"
	"dvgmu/test/internal/utils"
	fileentity "fesmu/contract/file/entity"
	fileenum "fesmu/contract/file/enum"
	enum "fesmu/contract/mdm/enum"
)

type MDM interface {
	MDMCheckPermission(context.Context, int64, enum.UserPermission) error
	MDMStudentProfile(context.Context, int64) (groupCode string, facultyCode int32, course int32, err error)
	MDMStudentProfileByRecordBook(context.Context, string) (models.StudentProfile, error)
	MDMStudentGroupMembersList(context.Context, int64, int32, int32, []string, string) ([]models.StudentGroupMember, error)
}

type DocumentGenerator interface {
	GenerateTemplateDocument(context.Context, int64, fileenum.DocumentType, map[string]string, map[string][][]string) (*fileentity.File, error)
}

type TestService struct {
	storage   *storage.TestStorage
	mdm       MDM
	documents DocumentGenerator
}

func NewTestService(testStorage *storage.TestStorage, mdm MDM, documents ...DocumentGenerator) *TestService {
	service := &TestService{storage: testStorage, mdm: mdm}
	if len(documents) > 0 {
		service.documents = documents[0]
	}
	return service
}

type OptionInput struct {
	Text      string
	IsCorrect bool
}

type QuestionInput struct {
	Prompt  string
	Section string
	Options []OptionInput
}

type TestInput struct {
	Title                   string
	Subject                 string
	Discipline              string
	FacultyCode             int32
	Course                  int32
	ExcellentFromPercent    int32
	GoodFromPercent         int32
	SatisfactoryFromPercent int32
	Type                    string
	ExamKind                string
	Questions               []QuestionInput
}

type SessionTargetInput struct {
	GroupCode  string
	Faculty    string
	Specialty  string
	Discipline string
	Semester   string
}

type SessionInput struct {
	TestID             int64
	Mode               string
	Scope              string
	DurationMinutes    int32
	QuestionCount      int32
	ShowResult         *bool
	RecordBook         string
	StudentRecordBooks []string
	SectionQuotas      []SessionSectionQuotaInput
	OpensAt            time.Time
	ClosesAt           time.Time
	Targets            []SessionTargetInput
}

type SessionSectionQuotaInput struct {
	Section       string
	QuestionCount int32
}

type AnswerInput struct {
	QuestionID int64
	OptionID   int64
}

func (s *TestService) Create(ctx context.Context, userID int64, input TestInput) (*models.Test, error) {
	test, err := prepareTest(input)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	test.OwnerUserID = userID
	test.CreatedAt = now
	test.UpdatedAt = now
	if err := s.storage.CreateTest(ctx, test); err != nil {
		return nil, err
	}
	return test, nil
}

func (s *TestService) ImportDocument(ctx context.Context, userID int64, testType, filename string, content []byte) ([]utils.ImportedQuestion, []string, error) {
	if err := s.requireTestManager(ctx, userID, testType); err != nil {
		return nil, nil, err
	}
	return utils.ParseTestDocument(filename, content)
}

func (s *TestService) Update(ctx context.Context, userID, testID int64, input TestInput) (*models.Test, error) {
	if testID <= 0 {
		return nil, utils.ErrInvalidTest
	}
	existing, err := s.storage.TestFetch(ctx, testID)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, existing.Type); err != nil {
		return nil, err
	}
	test, err := prepareTest(input)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return nil, err
	}
	test.ID = testID
	test.OwnerUserID = existing.OwnerUserID
	test.CreatedAt = existing.CreatedAt
	test.UpdatedAt = time.Now().UTC()
	if err := s.storage.UpdateTest(ctx, test); err != nil {
		return nil, err
	}
	return s.storage.TestFetch(ctx, testID)
}

func normalizeDiscipline(value, legacySubject string) (string, string, error) {
	subject := strings.TrimSpace(legacySubject)
	value = strings.TrimSpace(strings.ToLower(value))
	if value == "" || value == "unspecified" {
		if subject == "" {
			return "", "", utils.ErrInvalidTest
		}
		value = strings.ToLower(subject)
	}
	switch value {
	case "anatomy", "анатомия":
		return "anatomy", "Анатомия", nil
	case "pathophysiology", "патофизиология":
		return "pathophysiology", "Патофизиология", nil
	case "physiology", "физиология":
		return "physiology", "Физиология", nil
	case "pedagogy", "педагогика и методика преподавания":
		return "pedagogy", "Педагогика и методика преподавания", nil
	default:
		if subject == "" {
			return "", "", utils.ErrInvalidTest
		}
		return value, subject, nil
	}
}

func testRequiresSingleAnswer(testType, examKind string) bool {
	return testType == "exam" && (examKind == "gia" || examKind == "pre_exam")
}

func prepareTest(input TestInput) (*models.Test, error) {
	input.Title = strings.TrimSpace(input.Title)
	input.Type = strings.TrimSpace(strings.ToLower(input.Type))
	input.ExamKind = strings.TrimSpace(strings.ToLower(input.ExamKind))
	discipline, subject, err := normalizeDiscipline(input.Discipline, input.Subject)
	if err != nil {
		return nil, err
	}
	if input.ExcellentFromPercent == 0 && input.GoodFromPercent == 0 && input.SatisfactoryFromPercent == 0 {
		input.ExcellentFromPercent, input.GoodFromPercent, input.SatisfactoryFromPercent = 90, 80, 70
	}
	if input.Title == "" ||
		input.ExcellentFromPercent < 1 || input.ExcellentFromPercent > 100 ||
		input.GoodFromPercent < 1 || input.GoodFromPercent > 100 ||
		input.SatisfactoryFromPercent < 1 || input.SatisfactoryFromPercent > 100 ||
		input.ExcellentFromPercent <= input.GoodFromPercent || input.GoodFromPercent <= input.SatisfactoryFromPercent ||
		(input.Type != "current" && input.Type != "exam") || len(input.Questions) == 0 ||
		!validCourse(input.FacultyCode, input.Course) {
		return nil, utils.ErrInvalidTest
	}
	if input.Type == "current" && input.ExamKind != "" ||
		input.Type == "exam" && input.ExamKind != "gia" && input.ExamKind != "pre_exam" {
		return nil, utils.ErrInvalidTest
	}
	test := &models.Test{
		Title: input.Title, Subject: subject, Discipline: discipline, FacultyCode: input.FacultyCode,
		Course: input.Course, ExcellentFromPercent: input.ExcellentFromPercent, GoodFromPercent: input.GoodFromPercent,
		SatisfactoryFromPercent: input.SatisfactoryFromPercent, Type: input.Type, ExamKind: input.ExamKind,
		Questions: make([]models.Question, 0, len(input.Questions)),
	}
	for i, questionInput := range input.Questions {
		prompt := utils.StripQuestionNumbering(questionInput.Prompt)
		if prompt == "" || len(questionInput.Options) < 2 {
			return nil, fmt.Errorf("%w: question %d needs text and at least two options", utils.ErrInvalidTest, i+1)
		}
		correctCount := 0
		question := models.Question{Position: int32(i + 1), Prompt: prompt, Section: strings.TrimSpace(questionInput.Section), Options: make([]models.Option, 0, len(questionInput.Options))}
		for j, optionInput := range questionInput.Options {
			optionText := strings.TrimSpace(optionInput.Text)
			if optionText == "" {
				return nil, fmt.Errorf("%w: option %d in question %d is empty", utils.ErrInvalidTest, j+1, i+1)
			}
			if optionInput.IsCorrect {
				correctCount++
			}
			question.Options = append(question.Options, models.Option{
				Position: int32(j + 1), Text: optionText, IsCorrect: optionInput.IsCorrect,
			})
		}
		if correctCount == 0 {
			return nil, fmt.Errorf("%w: question %d must have at least one correct option", utils.ErrInvalidTest, i+1)
		}
		if testRequiresSingleAnswer(input.Type, input.ExamKind) && correctCount != 1 {
			return nil, fmt.Errorf("%w: exam question %d must have exactly one correct option", utils.ErrInvalidTest, i+1)
		}
		test.Questions = append(test.Questions, question)
	}
	return test, nil
}

func validFaculty(code int32) bool {
	switch code {
	case 10, 11, 20, 30, 40, 55, 56, 57, 60, 62, 64, 71:
		return true
	default:
		return false
	}
}

func validCourse(facultyCode, course int32) bool {
	if !validFaculty(facultyCode) || course < 1 {
		return false
	}
	maxCourse := int32(6)
	switch facultyCode {
	case 30, 40, 57:
		maxCourse = 5
	case 56, 71:
		maxCourse = 4
	case 60, 62, 64:
		maxCourse = 2
	}
	return course <= maxCourse
}

func (s *TestService) Fetch(ctx context.Context, userID, testID int64) (*models.Test, error) {
	if testID <= 0 {
		return nil, utils.ErrInvalidTest
	}
	test, err := s.storage.TestFetch(ctx, testID)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return nil, err
	}
	return test, nil
}

func (s *TestService) List(ctx context.Context, userID int64, testType string) ([]models.Test, error) {
	if testType != "" && testType != "exam" && testType != "current" {
		return nil, utils.ErrInvalidTest
	}
	if testType != "" {
		if err := s.requireTestManager(ctx, userID, testType); err != nil {
			return nil, err
		}
		return s.storage.TestsList(ctx, testType)
	}
	types, err := s.managedTestTypes(ctx, userID)
	if err != nil {
		return nil, err
	}
	var result []models.Test
	for _, kind := range types {
		tests, err := s.storage.TestsList(ctx, kind)
		if err != nil {
			return nil, err
		}
		result = append(result, tests...)
	}
	return result, nil
}

func (s *TestService) Delete(ctx context.Context, userID, testID int64) error {
	if testID <= 0 {
		return utils.ErrInvalidTest
	}
	test, err := s.storage.TestFetch(ctx, testID)
	if err != nil {
		return err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return err
	}
	return s.storage.DeleteTest(ctx, testID)
}

func (s *TestService) ArchiveTest(ctx context.Context, userID, testID int64, archived bool) error {
	if testID <= 0 {
		return utils.ErrInvalidTest
	}
	test, err := s.storage.TestFetch(ctx, testID)
	if err != nil {
		return err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return err
	}
	return s.storage.SetTestArchived(ctx, testID, archived)
}

func (s *TestService) ArchiveSession(ctx context.Context, userID, sessionID int64, archived bool) error {
	if sessionID <= 0 {
		return utils.ErrInvalidTest
	}
	session, err := s.storage.SessionFetch(ctx, sessionID)
	if err != nil {
		return err
	}
	if err := s.requireTestManager(ctx, userID, session.Test.Type); err != nil {
		return err
	}
	return s.storage.SetSessionArchived(ctx, sessionID, archived)
}

func (s *TestService) IssueSession(ctx context.Context, userID int64, input SessionInput) (*models.Session, error) {
	if input.TestID <= 0 || (input.Mode != "self" && input.Mode != "supervised") || input.DurationMinutes < 1 || input.DurationMinutes > 600 ||
		!validSessionWindow(input.Mode, input.OpensAt, input.ClosesAt, "open", time.Now().UTC()) {
		return nil, utils.ErrInvalidTest
	}
	now := time.Now().UTC()
	var opensAt, closesAt *time.Time
	if input.Mode == "supervised" {
		openTime, closeTime := input.OpensAt.UTC(), input.ClosesAt.UTC()
		opensAt, closesAt = &openTime, &closeTime
	}
	test, err := s.storage.TestFetch(ctx, input.TestID)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return nil, err
	}
	if test.Archived {
		return nil, utils.ErrInvalidTest
	}
	if input.QuestionCount == 0 {
		input.QuestionCount = int32(len(test.Questions))
	}
	if input.QuestionCount < 1 || input.QuestionCount > int32(len(test.Questions)) {
		return nil, utils.ErrInvalidTest
	}
	sectionQuotas, err := prepareSessionSectionQuotas(test.Questions, input.QuestionCount, input.SectionQuotas)
	if err != nil {
		return nil, err
	}
	if test.Type == "exam" && input.Mode != "supervised" {
		return nil, fmt.Errorf("%w: экзаменационные тесты проводятся под контролем", utils.ErrInvalidTest)
	}
	if input.Scope == "" {
		if len(input.Targets) > 0 {
			input.Scope = "groups"
		} else {
			input.Scope = "course"
		}
	}
	if input.Scope != "course" && input.Scope != "groups" && input.Scope != "student" ||
		input.Scope != "groups" && len(input.Targets) > 0 ||
		input.Scope == "groups" && len(input.Targets) == 0 ||
		input.Scope == "student" && len(input.StudentRecordBooks) == 0 && strings.TrimSpace(input.RecordBook) == "" {
		return nil, utils.ErrInvalidTest
	}
	var students []models.StudentProfile
	if input.Scope == "student" {
		students, err = s.studentTargetsForTest(ctx, test, input.StudentRecordBooks, input.RecordBook)
		if err != nil {
			return nil, err
		}
	}
	seen := make(map[string]struct{}, len(input.Targets))
	showResult := true
	if input.ShowResult != nil {
		showResult = *input.ShowResult
	}
	session := &models.Session{
		TestID: input.TestID, CreatedByUserID: userID, Mode: input.Mode, TargetScope: input.Scope,
		DurationMinutes: input.DurationMinutes, QuestionCount: input.QuestionCount, ShowResult: showResult,
		OpensAt: opensAt, ClosesAt: closesAt,
		Status: "open", CreatedAt: now,
		Targets: make([]models.SessionGroup, 0, len(input.Targets)), Students: make([]models.SessionStudent, 0, len(students)), SectionQuotas: sectionQuotas, Test: *test,
	}
	if len(students) > 0 {
		applyStudentTarget(session, students[0])
		for _, profile := range students {
			session.Students = append(session.Students, sessionStudentFromProfile(profile))
		}
	}
	for i, targetInput := range input.Targets {
		targetInput.GroupCode = strings.TrimSpace(targetInput.GroupCode)
		key := strings.ToLower(targetInput.GroupCode)
		if key == "" {
			return nil, fmt.Errorf("%w: target %d has no group code", utils.ErrInvalidTest, i+1)
		}
		if _, exists := seen[key]; exists {
			return nil, fmt.Errorf("%w: group %q is selected more than once", utils.ErrInvalidTest, targetInput.GroupCode)
		}
		seen[key] = struct{}{}
		session.Targets = append(session.Targets, models.SessionGroup{
			GroupCode: targetInput.GroupCode, Faculty: strings.TrimSpace(targetInput.Faculty),
			Specialty: strings.TrimSpace(targetInput.Specialty), Discipline: strings.TrimSpace(targetInput.Discipline),
			Semester: strings.TrimSpace(targetInput.Semester),
		})
	}
	if err := s.storage.TestSessionIssue(ctx, session); err != nil {
		return nil, err
	}
	return session, nil
}

func (s *TestService) UpdateSession(ctx context.Context, userID, sessionID int64, input SessionInput, status string) (*models.Session, error) {
	if sessionID <= 0 {
		return nil, utils.ErrSessionNotFound
	}
	test, err := s.storage.SessionTestFetch(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return nil, err
	}
	test, err = s.storage.TestFetch(ctx, test.ID)
	if err != nil {
		return nil, err
	}
	existingSession, err := s.storage.SessionFetch(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	showResult := existingSession.ShowResult
	if input.ShowResult != nil {
		showResult = *input.ShowResult
	}
	now := time.Now().UTC()
	if (input.Mode != "self" && input.Mode != "supervised") || input.DurationMinutes < 1 || input.DurationMinutes > 600 ||
		!validSessionWindow(input.Mode, input.OpensAt, input.ClosesAt, status, now) ||
		(input.Scope != "course" && input.Scope != "groups" && input.Scope != "student") || status != "open" && status != "closed" ||
		(input.Scope != "groups" && len(input.Targets) > 0) || (input.Scope == "groups" && len(input.Targets) == 0) ||
		(input.Scope == "student" && len(input.StudentRecordBooks) == 0 && strings.TrimSpace(input.RecordBook) == "") {
		return nil, utils.ErrInvalidTest
	}
	if input.QuestionCount < 1 || input.QuestionCount > int32(len(test.Questions)) {
		return nil, utils.ErrInvalidTest
	}
	sectionQuotas, err := prepareSessionSectionQuotas(test.Questions, input.QuestionCount, input.SectionQuotas)
	if err != nil {
		return nil, err
	}
	if test.Type == "exam" && input.Mode != "supervised" {
		return nil, fmt.Errorf("%w: экзаменационные тесты проводятся под контролем", utils.ErrInvalidTest)
	}
	var students []models.StudentProfile
	if input.Scope == "student" {
		students, err = s.studentTargetsForTest(ctx, test, input.StudentRecordBooks, input.RecordBook)
		if err != nil {
			return nil, err
		}
	}
	var opensAt, closesAt *time.Time
	if input.Mode == "supervised" {
		openTime, closeTime := input.OpensAt.UTC(), input.ClosesAt.UTC()
		opensAt, closesAt = &openTime, &closeTime
	}
	updated := &models.Session{
		ID: sessionID, TestID: test.ID, Mode: input.Mode, TargetScope: input.Scope, DurationMinutes: input.DurationMinutes,
		QuestionCount: input.QuestionCount, ShowResult: showResult, Status: status, OpensAt: opensAt, ClosesAt: closesAt,
		Test: *test, Targets: make([]models.SessionGroup, 0, len(input.Targets)), Students: make([]models.SessionStudent, 0, len(students)), SectionQuotas: sectionQuotas,
	}
	if len(students) > 0 {
		applyStudentTarget(updated, students[0])
		for _, profile := range students {
			updated.Students = append(updated.Students, sessionStudentFromProfile(profile))
		}
	}
	seen := make(map[string]struct{}, len(input.Targets))
	for index, target := range input.Targets {
		target.GroupCode = strings.TrimSpace(target.GroupCode)
		key := strings.ToLower(target.GroupCode)
		if key == "" {
			return nil, fmt.Errorf("%w: target %d has no group code", utils.ErrInvalidTest, index+1)
		}
		if _, exists := seen[key]; exists {
			return nil, fmt.Errorf("%w: group %q is selected more than once", utils.ErrInvalidTest, target.GroupCode)
		}
		seen[key] = struct{}{}
		updated.Targets = append(updated.Targets, models.SessionGroup{GroupCode: target.GroupCode, Faculty: strings.TrimSpace(target.Faculty), Specialty: strings.TrimSpace(target.Specialty), Discipline: strings.TrimSpace(target.Discipline), Semester: strings.TrimSpace(target.Semester)})
	}
	if err := s.storage.TestSessionUpdate(ctx, updated); err != nil {
		return nil, err
	}
	return s.storage.SessionFetch(ctx, sessionID)
}

func (s *TestService) StudentLookupByRecordBook(ctx context.Context, userID, testID int64, recordBook string) (models.StudentProfile, error) {
	if testID <= 0 {
		return models.StudentProfile{}, utils.ErrInvalidTest
	}
	test, err := s.storage.TestFetch(ctx, testID)
	if err != nil {
		return models.StudentProfile{}, err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return models.StudentProfile{}, err
	}
	return s.studentProfileForTest(ctx, test, recordBook)
}

func (s *TestService) studentProfileForTest(ctx context.Context, test *models.Test, recordBook string) (models.StudentProfile, error) {
	profile, err := s.studentAccessProfile(ctx, recordBook)
	if err != nil {
		return models.StudentProfile{}, err
	}
	if test.FacultyCode != 0 && test.FacultyCode != profile.FacultyCode || test.Course != 0 && test.Course != profile.Course {
		return models.StudentProfile{}, fmt.Errorf("%w: студент не соответствует факультету и курсу теста", utils.ErrInvalidTest)
	}
	return profile, nil
}

func applyStudentTarget(session *models.Session, profile models.StudentProfile) {
	session.StudentUserID = profile.UserID
	session.StudentFullName = profile.FullName
	session.StudentRecordBook = profile.RecordBook
	session.StudentGroupCode = profile.GroupCode
	session.StudentFaculty = profile.Faculty
	session.StudentFacultyCode = profile.FacultyCode
	session.StudentCourse = profile.Course
	session.StudentEducationForm = profile.EducationForm
	session.StudentAdmissionYear = profile.AdmissionYear
}

func sessionStudentFromProfile(profile models.StudentProfile) models.SessionStudent {
	return models.SessionStudent{
		UserID: profile.UserID, FullName: profile.FullName, RecordBook: profile.RecordBook,
		GroupCode: profile.GroupCode, Faculty: profile.Faculty, FacultyCode: profile.FacultyCode,
		Course: profile.Course, EducationForm: profile.EducationForm, AdmissionYear: profile.AdmissionYear,
	}
}

func prepareSessionSectionQuotas(questions []models.Question, questionCount int32, inputs []SessionSectionQuotaInput) ([]models.SessionSectionQuota, error) {
	if len(inputs) == 0 {
		return nil, nil
	}
	available := make(map[string]int32, len(questions))
	for i := range questions {
		key := strings.ToLower(strings.TrimSpace(questions[i].Section))
		available[key]++
	}
	seen := make(map[string]struct{}, len(inputs))
	quotas := make([]models.SessionSectionQuota, 0, len(inputs))
	var total int32
	for i, input := range inputs {
		section := strings.TrimSpace(input.Section)
		key := strings.ToLower(section)
		if input.QuestionCount < 0 || available[key] == 0 {
			return nil, fmt.Errorf("%w: section quota %d is invalid", utils.ErrInvalidTest, i+1)
		}
		if _, exists := seen[key]; exists {
			return nil, fmt.Errorf("%w: duplicate section quota %q", utils.ErrInvalidTest, section)
		}
		seen[key] = struct{}{}
		if input.QuestionCount > available[key] {
			return nil, fmt.Errorf("%w: section %q has only %d questions", utils.ErrInvalidTest, section, available[key])
		}
		total += input.QuestionCount
		quotas = append(quotas, models.SessionSectionQuota{Section: section, QuestionCount: input.QuestionCount})
	}
	if total != questionCount || total < 1 {
		return nil, fmt.Errorf("%w: section quotas must add up to the number of questions in the attempt", utils.ErrInvalidTest)
	}
	return quotas, nil
}

func (s *TestService) studentTargetsForTest(ctx context.Context, test *models.Test, recordBooks []string, fallback string) ([]models.StudentProfile, error) {
	if len(recordBooks) == 0 && strings.TrimSpace(fallback) != "" {
		recordBooks = []string{fallback}
	}
	if len(recordBooks) == 0 || len(recordBooks) > 100 {
		return nil, utils.ErrInvalidTest
	}
	seen := make(map[int64]struct{}, len(recordBooks))
	profiles := make([]models.StudentProfile, 0, len(recordBooks))
	for _, recordBook := range recordBooks {
		profile, err := s.studentProfileForTest(ctx, test, recordBook)
		if err != nil {
			return nil, err
		}
		if _, exists := seen[profile.UserID]; exists {
			continue
		}
		seen[profile.UserID] = struct{}{}
		profiles = append(profiles, profile)
	}
	if len(profiles) == 0 {
		return nil, utils.ErrInvalidTest
	}
	return profiles, nil
}

func validSessionWindow(mode string, opensAt, closesAt time.Time, status string, now time.Time) bool {
	if mode == "self" {
		return opensAt.IsZero() && closesAt.IsZero()
	}
	if mode != "supervised" || opensAt.IsZero() || closesAt.IsZero() || !opensAt.Before(closesAt) {
		return false
	}
	return status != "open" || closesAt.After(now)
}

func (s *TestService) SessionsList(ctx context.Context, userID int64, testType string) ([]models.Session, error) {
	if testType != "" && testType != "exam" && testType != "current" {
		return nil, utils.ErrInvalidTest
	}
	if testType != "" {
		if err := s.requireTestResultsAccess(ctx, userID, testType); err != nil {
			return nil, err
		}
		return s.storage.TestSessionsList(ctx, testType)
	}
	types, err := s.managedTestTypes(ctx, userID)
	if err != nil && !errors.Is(err, utils.ErrPermissionDenied) {
		return nil, err
	}
	canApprove, permissionErr := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE)
	if permissionErr != nil {
		return nil, permissionErr
	}
	if canApprove {
		types = []string{"current", "exam"}
	} else if err != nil {
		return nil, err
	}
	var result []models.Session
	for _, kind := range types {
		sessions, err := s.storage.TestSessionsList(ctx, kind)
		if err != nil {
			return nil, err
		}
		result = append(result, sessions...)
	}
	return result, nil
}

func (s *TestService) StudentSessionsList(ctx context.Context, userID int64) ([]models.StudentSession, error) {
	groupCode, facultyCode, course, err := s.mdm.MDMStudentProfile(ctx, userID)
	if err != nil {
		return nil, err
	}
	return s.storage.StudentSessionsList(ctx, userID, groupCode, facultyCode, course)
}

func (s *TestService) PublicStudentSessionsList(ctx context.Context, recordBook string) ([]models.StudentSession, models.StudentProfile, error) {
	profile, err := s.studentAccessProfile(ctx, recordBook)
	if err != nil {
		return nil, models.StudentProfile{}, err
	}
	sessions, err := s.storage.StudentSessionsList(ctx, profile.UserID, profile.GroupCode, profile.FacultyCode, profile.Course)
	if err != nil {
		return nil, models.StudentProfile{}, err
	}
	return sessions, profile, nil
}

func (s *TestService) PublicAttemptStart(ctx context.Context, recordBook string, sessionID int64, rulesAccepted bool) (*models.Attempt, error) {
	if !rulesAccepted {
		return nil, utils.ErrRulesNotAccepted
	}
	profile, err := s.studentAccessProfile(ctx, recordBook)
	if err != nil {
		return nil, err
	}
	if sessionID <= 0 {
		return nil, utils.ErrSessionNotFound
	}
	return s.storage.AttemptStart(ctx, sessionID, profile.UserID, profile.GroupCode, profile.FacultyCode, profile.Course, time.Now().UTC())
}

func (s *TestService) PublicAttemptSubmit(ctx context.Context, recordBook string, attemptID int64, submitted []AnswerInput, autoSubmitted bool) (*models.Attempt, error) {
	profile, err := s.studentAccessProfile(ctx, recordBook)
	if err != nil {
		return nil, err
	}
	if attemptID <= 0 {
		return nil, utils.ErrAttemptNotFound
	}
	return s.AttemptSubmit(ctx, profile.UserID, attemptID, submitted, autoSubmitted)
}

func (s *TestService) studentAccessProfile(ctx context.Context, recordBook string) (models.StudentProfile, error) {
	recordBook = strings.TrimSpace(recordBook)
	if len(recordBook) != 7 {
		return models.StudentProfile{}, utils.ErrInvalidRecordBook
	}
	for _, digit := range recordBook {
		if digit < '0' || digit > '9' {
			return models.StudentProfile{}, utils.ErrInvalidRecordBook
		}
	}
	profile, err := s.mdm.MDMStudentProfileByRecordBook(ctx, recordBook)
	if err != nil {
		return models.StudentProfile{}, err
	}
	return profile, nil
}

func (s *TestService) AttemptStart(ctx context.Context, userID, sessionID int64, rulesAccepted bool) (*models.Attempt, error) {
	if !rulesAccepted {
		return nil, utils.ErrRulesNotAccepted
	}
	groupCode, facultyCode, course, err := s.mdm.MDMStudentProfile(ctx, userID)
	if err != nil {
		return nil, err
	}
	if sessionID <= 0 {
		return nil, utils.ErrSessionNotFound
	}
	return s.storage.AttemptStart(ctx, sessionID, userID, groupCode, facultyCode, course, time.Now().UTC())
}

func (s *TestService) PublicAttemptAnswerSave(ctx context.Context, recordBook string, attemptID, questionID int64, optionIDs []int64) error {
	profile, err := s.mdm.MDMStudentProfileByRecordBook(ctx, recordBook)
	if err != nil {
		return err
	}
	return s.AttemptAnswerSave(ctx, profile.UserID, attemptID, questionID, optionIDs)
}

func (s *TestService) AttemptAnswerSave(ctx context.Context, userID, attemptID, questionID int64, optionIDs []int64) error {
	if attemptID <= 0 || questionID <= 0 {
		return utils.ErrInvalidAnswer
	}
	attempt, err := s.storage.AttemptFetch(ctx, attemptID)
	if err != nil {
		return err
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
		if err := s.storage.ExpireAttempt(ctx, attemptID, userID, deadline); err != nil && !errors.Is(err, utils.ErrAttemptExpired) {
			return err
		}
		return utils.ErrAttemptExpired
	}
	var question *models.Question
	for i := range attempt.Session.Test.Questions {
		if attempt.Session.Test.Questions[i].ID == questionID {
			question = &attempt.Session.Test.Questions[i]
			break
		}
	}
	if question == nil || testRequiresSingleAnswer(attempt.Session.Test.Type, attempt.Session.Test.ExamKind) && len(optionIDs) > 1 {
		return utils.ErrInvalidAnswer
	}
	seen := make(map[int64]struct{}, len(optionIDs))
	answers := make([]models.Answer, 0, len(optionIDs))
	for _, optionID := range optionIDs {
		if _, exists := seen[optionID]; exists {
			return utils.ErrInvalidAnswer
		}
		seen[optionID] = struct{}{}
		optionFound := false
		for _, option := range question.Options {
			if option.ID == optionID {
				optionFound = true
				break
			}
		}
		if !optionFound {
			return utils.ErrInvalidAnswer
		}
		answers = append(answers, models.Answer{QuestionID: questionID, OptionID: optionID})
	}
	return s.storage.SaveAttemptQuestionAnswers(ctx, attemptID, userID, questionID, answers)
}

func (s *TestService) AttemptSubmit(ctx context.Context, userID, attemptID int64, submitted []AnswerInput, autoSubmitted bool) (*models.Attempt, error) {
	if attemptID <= 0 {
		return nil, utils.ErrAttemptNotFound
	}
	attempt, err := s.storage.AttemptFetch(ctx, attemptID)
	if err != nil {
		return nil, err
	}
	if attempt.UserID != userID {
		return nil, utils.ErrPermissionDenied
	}
	if attempt.Status == "completed" {
		return nil, utils.ErrAttemptCompleted
	}
	if attempt.Status == "expired" {
		return nil, utils.ErrAttemptExpired
	}
	now := time.Now().UTC()
	deadline := attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)
	if autoSubmitted {
		if now.Before(deadline) {
			return nil, utils.ErrAttemptTimeRemaining
		}
		now = deadline
	} else if !now.Before(deadline) {
		_ = s.storage.ExpireAttempt(ctx, attemptID, userID, now)
		return nil, utils.ErrAttemptExpired
	}
	questions := make(map[int64]models.Question, len(attempt.Session.Test.Questions))
	for _, question := range attempt.Session.Test.Questions {
		questions[question.ID] = question
	}
	selectedByQuestion := make(map[int64]map[int64]struct{}, len(submitted))
	answers := make([]models.Answer, 0, len(submitted))
	for _, input := range submitted {
		question, exists := questions[input.QuestionID]
		if !exists {
			return nil, utils.ErrInvalidAnswer
		}
		selectedOptions := selectedByQuestion[input.QuestionID]
		if selectedOptions == nil {
			selectedOptions = make(map[int64]struct{})
			selectedByQuestion[input.QuestionID] = selectedOptions
		}
		if _, duplicate := selectedOptions[input.OptionID]; duplicate {
			return nil, utils.ErrInvalidAnswer
		}
		if testRequiresSingleAnswer(attempt.Session.Test.Type, attempt.Session.Test.ExamKind) && len(selectedOptions) > 0 {
			return nil, utils.ErrInvalidAnswer
		}
		optionFound := false
		for _, option := range question.Options {
			if option.ID == input.OptionID {
				optionFound = true
				break
			}
		}
		if !optionFound {
			return nil, utils.ErrInvalidAnswer
		}
		selectedOptions[input.OptionID] = struct{}{}
		answers = append(answers, models.Answer{QuestionID: input.QuestionID, OptionID: input.OptionID})
	}
	if !autoSubmitted {
		for questionID := range questions {
			if len(selectedByQuestion[questionID]) == 0 {
				return nil, utils.ErrUnansweredQuestions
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
		if len(selectedOptions) != len(correctOptions) || len(correctOptions) == 0 {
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
	totalCount := int32(len(questions))
	scorePercent := 0.0
	if totalCount > 0 {
		scorePercent = float64(correctCount) * 100 / float64(totalCount)
	}
	return s.storage.CompleteAttempt(ctx, attemptID, userID, answers, correctCount, totalCount, scorePercent, now, autoSubmitted)
}

func (s *TestService) SessionStatistics(ctx context.Context, userID, sessionID int64) (*models.SessionStatistics, int32, int32, float64, error) {
	if sessionID <= 0 {
		return nil, 0, 0, 0, utils.ErrSessionNotFound
	}
	test, err := s.storage.SessionTestFetch(ctx, sessionID)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	if err := s.requireTestResultsAccess(ctx, userID, test.Type); err != nil {
		return nil, 0, 0, 0, err
	}
	statistics, err := s.storage.SessionStatistics(ctx, sessionID)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	started := int32(len(statistics.Attempts))
	var completed int32
	var scoreTotal float64
	for _, attempt := range statistics.Attempts {
		if attempt.Status == "completed" {
			completed++
			scoreTotal += attempt.ScorePercent
		}
	}
	average := 0.0
	if completed > 0 {
		average = scoreTotal / float64(completed)
	}
	return statistics, started, completed, average, nil
}

func (s *TestService) ApproveSessionResults(ctx context.Context, userID, sessionID int64) error {
	if sessionID <= 0 {
		return utils.ErrSessionNotFound
	}
	if err := s.mdm.MDMCheckPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE); err != nil {
		return err
	}
	if _, err := s.storage.SessionTestFetch(ctx, sessionID); err != nil {
		return err
	}
	return s.storage.ApproveSessionResults(ctx, sessionID)
}

func (s *TestService) ResetCompletedAttempt(ctx context.Context, userID, sessionID, studentUserID int64) error {
	if sessionID <= 0 || studentUserID <= 0 {
		return utils.ErrInvalidTest
	}
	test, err := s.storage.SessionTestFetch(ctx, sessionID)
	if err != nil {
		return err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return err
	}
	return s.storage.ResetCompletedAttempt(ctx, sessionID, studentUserID)
}

func (s *TestService) SessionClose(ctx context.Context, userID, sessionID int64) error {
	if sessionID <= 0 {
		return utils.ErrSessionNotFound
	}
	test, err := s.storage.SessionTestFetch(ctx, sessionID)
	if err != nil {
		return err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return err
	}
	return s.storage.SessionClose(ctx, sessionID)
}

func (s *TestService) requireTestManager(ctx context.Context, userID int64, testType string) error {
	if testType != "current" && testType != "exam" {
		return utils.ErrInvalidTest
	}
	allowed, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
	if err != nil {
		return err
	}
	if allowed {
		return nil
	}
	required := enum.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE
	if testType == "exam" {
		required = enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE
	}
	allowed, err = s.hasPermission(ctx, userID, required)
	if err != nil {
		return err
	}
	if !allowed {
		return utils.ErrPermissionDenied
	}
	return nil
}

func (s *TestService) requireTestResultsAccess(ctx context.Context, userID int64, testType string) error {
	if err := s.requireTestManager(ctx, userID, testType); err == nil {
		return nil
	} else if !errors.Is(err, utils.ErrPermissionDenied) {
		return err
	}
	return s.mdm.MDMCheckPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE)
}

func (s *TestService) managedTestTypes(ctx context.Context, userID int64) ([]string, error) {
	legacyAllowed, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
	if err != nil {
		return nil, err
	}
	if legacyAllowed {
		return []string{"current", "exam"}, nil
	}
	allowed := make([]string, 0, 2)
	for _, item := range []struct {
		name       string
		permission enum.UserPermission
	}{
		{name: "current", permission: enum.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE},
		{name: "exam", permission: enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE},
	} {
		ok, err := s.hasPermission(ctx, userID, item.permission)
		if err != nil {
			return nil, err
		}
		if ok {
			allowed = append(allowed, item.name)
		}
	}
	if len(allowed) == 0 {
		return nil, utils.ErrPermissionDenied
	}
	return allowed, nil
}

func (s *TestService) hasPermission(ctx context.Context, userID int64, permission enum.UserPermission) (bool, error) {
	err := s.mdm.MDMCheckPermission(ctx, userID, permission)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, utils.ErrPermissionDenied) {
		return false, nil
	}
	return false, err
}

func (s *TestService) requireManager(ctx context.Context, userID int64) error {
	return s.mdm.MDMCheckPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
}
