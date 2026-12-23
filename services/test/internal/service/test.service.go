package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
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
	MDMTeachingSectorIDs(context.Context, int64) ([]int64, error)
	MDMStudentProfile(context.Context, int64) (groupCode string, facultyCode int32, course int32, err error)
	MDMStudentProfileByRecordBook(context.Context, string) (models.StudentProfile, error)
	MDMStudentGroupMembersList(context.Context, int64, int32, int32, []string, string) ([]models.StudentGroupMember, error)
}

type DocumentGenerator interface {
	GenerateTemplateDocument(context.Context, int64, fileenum.DocumentType, map[string]string, map[string][][]string) (*fileentity.File, error)
}

type TestImageStorage interface {
	SaveTestImage(context.Context, int64, string, []byte) (*fileentity.File, error)
	FetchTestImages(context.Context, []int64) ([]models.TestImage, error)
}

type TestService struct {
	log       *slog.Logger
	storage   *storage.TestStorage
	mdm       MDM
	documents DocumentGenerator
	images    TestImageStorage
}

func NewTestService(testStorage *storage.TestStorage, mdm MDM, log *slog.Logger, documents ...DocumentGenerator) *TestService {
	service := &TestService{log: log, storage: testStorage, mdm: mdm}
	if len(documents) > 0 {
		service.documents = documents[0]
		service.images, _ = documents[0].(TestImageStorage)
	}
	return service
}

type OptionInput struct {
	Text      string
	IsCorrect bool
}

type QuestionInput struct {
	Prompt       string
	Section      string
	ImageFileIDs []int64
	Options      []OptionInput
}

type TestInput struct {
	CloneSourceTestID       int64
	Title                   string
	Subject                 string
	Discipline              string
	FacultyCode             int32
	Course                  int32
	ExcellentFromPercent    int32
	GoodFromPercent         int32
	SatisfactoryFromPercent int32
	Type                    string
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
	RandomPerStudent   bool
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

// CopySection returns an independent draft, including copies of its images.
func (s *TestService) CopySection(ctx context.Context, userID, sourceID int64, section string) ([]models.Question, error) {
	source, err := s.Fetch(ctx, userID, sourceID)
	if err != nil {
		return nil, err
	}
	if source.Archived || source.VariantSourceTestID != 0 || strings.TrimSpace(section) == "" {
		return nil, utils.ErrInvalidTest
	}
	questions := make([]models.Question, 0)
	for _, question := range source.Questions {
		if strings.EqualFold(strings.TrimSpace(question.Section), strings.TrimSpace(section)) {
			question.ImageFileIDs = append([]int64(nil), question.ImageFileIDs...)
			questions = append(questions, question)
		}
	}
	if len(questions) == 0 {
		return nil, utils.ErrInvalidTest
	}
	target := &models.Test{Type: source.Type, Questions: questions}
	if err := s.copyCloneImages(ctx, userID, sourceID, target); err != nil {
		return nil, err
	}
	return target.Questions, nil
}

func (s *TestService) Create(ctx context.Context, userID int64, input TestInput) (*models.Test, error) {
	test, err := prepareTest(input)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return nil, err
	}
	if test.Type == "current" {
		global, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
		if err != nil {
			return nil, err
		}
		if !global {
			test.TeachingSectorIDs, err = s.mdm.MDMTeachingSectorIDs(ctx, userID)
			if err != nil {
				return nil, fmt.Errorf("resolve teacher department from MDM: %w", err)
			}
			if len(test.TeachingSectorIDs) == 0 {
				return nil, utils.ErrPermissionDenied
			}
		}
	}
	if input.CloneSourceTestID > 0 {
		if err := s.copyCloneImages(ctx, userID, input.CloneSourceTestID, test); err != nil {
			return nil, err
		}
	}
	if err := s.validateQuestionImages(ctx, userID, test.Questions); err != nil {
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
	questions, warnings, err := utils.ParseTestDocument(filename, content)
	if err != nil {
		return nil, warnings, err
	}
	for i := range questions {
		for _, image := range questions[i].Images {
			if s.images == nil {
				return nil, nil, fmt.Errorf("test image storage is not configured")
			}
			file, err := s.images.SaveTestImage(ctx, userID, image.FileName, image.Content)
			if err != nil {
				return nil, nil, fmt.Errorf("validate and save embedded image in Files: %w", err)
			}
			questions[i].ImageFileIDs = append(questions[i].ImageFileIDs, file.GetId())
			questions[i].Images[len(questions[i].ImageFileIDs)-1].MIME = file.GetMimeType()
		}
	}
	return questions, warnings, nil
}

func (s *TestService) UploadTestImage(ctx context.Context, userID int64, testType, filename string, content []byte) (*fileentity.File, error) {
	if err := s.requireTestManager(ctx, userID, testType); err != nil {
		return nil, err
	}
	if s.images == nil {
		return nil, fmt.Errorf("test image storage is not configured")
	}
	return s.images.SaveTestImage(ctx, userID, filename, content)
}

func (s *TestService) Update(ctx context.Context, userID, testID int64, input TestInput) (*models.Test, error) {
	if testID <= 0 {
		return nil, utils.ErrInvalidTest
	}
	existing, err := s.storage.TestFetch(ctx, testID)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestAccess(ctx, userID, existing); err != nil {
		return nil, err
	}
	test, err := prepareTest(input)
	if err != nil {
		return nil, err
	}
	if test.Type != existing.Type {
		return nil, utils.ErrInvalidTest
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return nil, err
	}
	if test.Type == "current" {
		global, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
		if err != nil {
			return nil, err
		}
		if global {
			test.TeachingSectorIDs = append([]int64(nil), existing.TeachingSectorIDs...)
		} else {
			sectors, err := s.mdm.MDMTeachingSectorIDs(ctx, userID)
			if err != nil {
				return nil, fmt.Errorf("resolve teacher department from MDM: %w", err)
			}
			if len(sectors) == 0 || len(existing.TeachingSectorIDs) > 0 && !intersectsSectorIDs(existing.TeachingSectorIDs, sectors) {
				return nil, utils.ErrPermissionDenied
			}
			test.TeachingSectorIDs = append([]int64(nil), existing.TeachingSectorIDs...)
			if len(test.TeachingSectorIDs) == 0 {
				test.TeachingSectorIDs = sectors
			}
		}
	}
	if err := s.validateQuestionImages(ctx, userID, test.Questions, existing.Questions); err != nil {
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

func validTestType(kind string) bool { return kind == "current" || isExamType(kind) }
func isExamType(kind string) bool    { return kind == "exam" || kind == "pre_exam" || kind == "gia" }

func prepareTest(input TestInput) (*models.Test, error) {
	input.Title = strings.TrimSpace(input.Title)
	input.Type = strings.TrimSpace(strings.ToLower(input.Type))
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
		!validTestType(input.Type) || len(input.Questions) == 0 ||
		!validCourse(input.FacultyCode, input.Course) {
		return nil, utils.ErrInvalidTest
	}
	test := &models.Test{
		Title: input.Title, Subject: subject, Discipline: discipline, FacultyCode: input.FacultyCode,
		Course: input.Course, ExcellentFromPercent: input.ExcellentFromPercent, GoodFromPercent: input.GoodFromPercent,
		SatisfactoryFromPercent: input.SatisfactoryFromPercent, Type: input.Type,
		Questions: make([]models.Question, 0, len(input.Questions)),
	}
	for i, questionInput := range input.Questions {
		prompt := utils.StripQuestionNumbering(questionInput.Prompt)
		if prompt == "" || len(questionInput.Options) < 2 {
			return nil, fmt.Errorf("%w: question %d needs text and at least two options", utils.ErrInvalidTest, i+1)
		}
		correctCount := 0
		question := models.Question{Position: int32(i + 1), Prompt: prompt, Section: strings.TrimSpace(questionInput.Section), ImageFileIDs: append([]int64(nil), questionInput.ImageFileIDs...), Options: make([]models.Option, 0, len(questionInput.Options))}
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
		if input.Type != "current" && correctCount != 1 {
			return nil, fmt.Errorf("%w: exam question %d must have exactly one correct option", utils.ErrInvalidTest, i+1)
		}
		test.Questions = append(test.Questions, question)
	}
	return test, nil
}

// Copy only images referenced by a source bank the caller may manage.
// Other images are validated as ordinary uploads owned by the caller.
func (s *TestService) copyCloneImages(ctx context.Context, userID, sourceID int64, target *models.Test) error {
	source, err := s.Fetch(ctx, userID, sourceID)
	if err != nil {
		return err
	}
	if source.Type != target.Type || source.Archived || source.VariantSourceTestID != 0 {
		return utils.ErrInvalidTest
	}
	allowed := map[int64]bool{}
	for _, question := range source.Questions {
		for _, id := range question.ImageFileIDs {
			allowed[id] = true
		}
	}
	if len(allowed) == 0 {
		return nil
	}
	needed := []int64{}
	seen := map[int64]bool{}
	for _, question := range target.Questions {
		for _, id := range question.ImageFileIDs {
			if allowed[id] && !seen[id] {
				needed = append(needed, id)
				seen[id] = true
			}
		}
	}
	if len(needed) == 0 {
		return nil
	}
	if s.images == nil {
		return fmt.Errorf("test image storage is not configured")
	}
	images, err := s.images.FetchTestImages(ctx, needed)
	if err != nil {
		return err
	}
	replacements := map[int64]int64{}
	for _, image := range images {
		extension := ".png"
		switch image.MIME {
		case "image/jpeg":
			extension = ".jpg"
		case "image/webp":
			extension = ".webp"
		case "image/gif":
			extension = ".gif"
		}
		file, err := s.images.SaveTestImage(ctx, userID, "copy"+extension, image.Content)
		if err != nil {
			return err
		}
		replacements[image.FileID] = file.GetId()
	}
	if len(replacements) != len(needed) {
		return fmt.Errorf("%w: source image unavailable", utils.ErrInvalidTest)
	}
	for i := range target.Questions {
		for j, id := range target.Questions[i].ImageFileIDs {
			if replacement, ok := replacements[id]; ok {
				target.Questions[i].ImageFileIDs[j] = replacement
			}
		}
	}
	return nil
}

func (s *TestService) validateQuestionImages(ctx context.Context, ownerID int64, questions []models.Question, existing ...[]models.Question) error {
	previous := map[int64]bool{}
	for _, list := range existing {
		for _, question := range list {
			for _, id := range question.ImageFileIDs {
				previous[id] = true
			}
		}
	}
	ids := make([]int64, 0)
	seen := make(map[int64]bool)
	for _, question := range questions {
		if len(question.ImageFileIDs) > 10 {
			return fmt.Errorf("%w: a question may contain at most 10 images", utils.ErrInvalidTest)
		}
		questionSeen := make(map[int64]bool, len(question.ImageFileIDs))
		for _, id := range question.ImageFileIDs {
			if id <= 0 || questionSeen[id] {
				return fmt.Errorf("%w: invalid or repeated image reference in a question", utils.ErrInvalidTest)
			}
			questionSeen[id] = true
			if seen[id] {
				continue
			}
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	if s.images == nil {
		return fmt.Errorf("test image storage is not configured")
	}
	if len(ids) > 500 {
		return fmt.Errorf("%w: test contains too many image files", utils.ErrInvalidTest)
	}
	images, err := s.images.FetchTestImages(ctx, ids)
	if err != nil {
		return fmt.Errorf("validate test images in Files: %w", err)
	}
	if len(images) != len(ids) {
		return fmt.Errorf("%w: some test images are unavailable", utils.ErrInvalidTest)
	}
	for _, image := range images {
		if image.OwnerUserID != ownerID && !previous[image.FileID] {
			return fmt.Errorf("%w: an image belongs to another user", utils.ErrInvalidTest)
		}
	}
	return nil
}

func (s *TestService) hydrateAttemptImages(ctx context.Context, attempt *models.Attempt) (*models.Attempt, error) {
	if s.images == nil {
		for i := range attempt.Session.Test.Questions {
			if len(attempt.Session.Test.Questions[i].ImageFileIDs) > 0 {
				return nil, fmt.Errorf("test image storage is not configured")
			}
		}
		return attempt, nil
	}
	ids := make([]int64, 0)
	seen := make(map[int64]bool)
	for i := range attempt.Session.Test.Questions {
		for _, id := range attempt.Session.Test.Questions[i].ImageFileIDs {
			if !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	if len(ids) == 0 {
		return attempt, nil
	}
	images, err := s.images.FetchTestImages(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("fetch test images from Files: %w", err)
	}
	byID := make(map[int64]models.TestImage, len(images))
	for _, image := range images {
		byID[image.FileID] = image
	}
	for i := range attempt.Session.Test.Questions {
		question := &attempt.Session.Test.Questions[i]
		question.Images = make([]models.TestImage, 0, len(question.ImageFileIDs))
		for _, id := range question.ImageFileIDs {
			image, ok := byID[id]
			if !ok {
				return nil, fmt.Errorf("test image %d was not returned by Files", id)
			}
			question.Images = append(question.Images, image)
		}
	}
	return attempt, nil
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
		return nil, err
	}
	return test, nil
}

func (s *TestService) SaveTestStructure(ctx context.Context, userID, testID int64, inputs []SessionSectionQuotaInput) (*models.Test, error) {
	if testID <= 0 || len(inputs) == 0 {
		return nil, utils.ErrInvalidTest
	}
	test, err := s.storage.TestFetch(ctx, testID)
	if err != nil {
		return nil, err
	}
	if !validTestType(test.Type) || test.Archived || test.VariantSourceTestID != 0 {
		return nil, utils.ErrInvalidTest
	}
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
		return nil, err
	}
	var count int32
	for _, input := range inputs {
		if input.QuestionCount < 1 || input.QuestionCount > int32(len(test.Questions))-count {
			return nil, utils.ErrInvalidTest
		}
		count += input.QuestionCount
	}
	quotas, err := prepareSessionSectionQuotas(test.Questions, count, inputs)
	if err != nil {
		return nil, err
	}
	structure := make([]models.SectionQuestionQuota, 0, len(quotas))
	for _, quota := range quotas {
		if quota.Section == "" {
			return nil, utils.ErrInvalidTest
		}
		structure = append(structure, models.SectionQuestionQuota{Section: quota.Section, QuestionCount: quota.QuestionCount})
	}
	if err := s.storage.SaveTestStructure(ctx, testID, structure); err != nil {
		return nil, err
	}
	return s.storage.TestFetch(ctx, testID)
}

func (s *TestService) List(ctx context.Context, userID int64, testType string) ([]models.Test, error) {
	if testType != "" && !validTestType(testType) {
		return nil, utils.ErrInvalidTest
	}
	if testType != "" {
		if err := s.requireTestManager(ctx, userID, testType); err != nil {
			return nil, err
		}
		tests, err := s.storage.TestsList(ctx, testType)
		if err != nil || testType != "current" {
			return tests, err
		}
		return s.filterCurrentTests(ctx, userID, tests)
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
		if kind == "current" {
			tests, err = s.filterCurrentTests(ctx, userID, tests)
			if err != nil {
				return nil, err
			}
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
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
	if err := s.requireTestAccess(ctx, userID, &session.Test); err != nil {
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
		return nil, err
	}
	if test.Archived {
		return nil, utils.ErrInvalidTest
	}
	isGiaVariant := test.Type == "gia" && test.VariantSourceTestID > 0
	isStructured := !isGiaVariant && test.VariantSourceTestID == 0 && len(test.SectionQuotas) > 0
	// A ready-made pre-exam test can be issued in full without section quotas.
	isFullPreExam := test.Type == "pre_exam" && !isStructured && !isGiaVariant
	if !isGiaVariant && !isStructured && !isFullPreExam {
		return nil, fmt.Errorf("%w: сначала сохраните структуру теста", utils.ErrInvalidTest)
	}
	if isFullPreExam {
		input.QuestionCount = int32(len(test.Questions))
		input.SectionQuotas = nil
		input.RandomPerStudent = false
	}
	if isStructured {
		input.SectionQuotas = nil
		input.QuestionCount = 0
		for _, quota := range test.SectionQuotas {
			input.SectionQuotas = append(input.SectionQuotas, SessionSectionQuotaInput{Section: quota.Section, QuestionCount: quota.QuestionCount})
			input.QuestionCount += quota.QuestionCount
		}
	}
	if input.QuestionCount == 0 {
		input.QuestionCount = int32(len(test.Questions))
	}
	if input.QuestionCount < 1 || input.QuestionCount > int32(len(test.Questions)) {
		return nil, utils.ErrInvalidTest
	}
	if isGiaVariant && (input.QuestionCount != int32(len(test.Questions)) || len(input.SectionQuotas) > 0) {
		return nil, fmt.Errorf("%w: для варианта ГИА выдаётся весь сформированный набор вопросов", utils.ErrInvalidTest)
	}
	sectionQuotas, err := prepareSessionSectionQuotas(test.Questions, input.QuestionCount, input.SectionQuotas)
	if err != nil {
		return nil, err
	}
	if isExamType(test.Type) && input.Mode != "supervised" {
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
		input.Scope == "course" && len(input.StudentRecordBooks) > 0 ||
		input.Scope == "groups" && len(input.Targets) == 0 ||
		input.Scope == "student" && len(input.StudentRecordBooks) == 0 && strings.TrimSpace(input.RecordBook) == "" {
		return nil, utils.ErrInvalidTest
	}
	var students []models.StudentProfile
	if input.Scope == "student" || input.Scope == "groups" && len(input.StudentRecordBooks) > 0 {
		students, err = s.studentTargetsForTest(ctx, test, input.StudentRecordBooks, input.RecordBook)
		if err != nil {
			return nil, err
		}
	}
	seen := make(map[string]struct{}, len(input.Targets))
	showResult := test.Type == "current"
	if isStructured && !input.RandomPerStudent {
		ids := storage.RandomizedQuestionIDs(test.Questions, input.QuestionCount, sectionQuotas)
		if len(ids) != int(input.QuestionCount) {
			return nil, utils.ErrInvalidTest
		}
		snapshot := *test
		snapshot.Questions = storage.QuestionsInAttemptOrder(test.Questions, ids)
		test = &snapshot
	}
	session := &models.Session{
		TestID: input.TestID, CreatedByUserID: userID, Mode: input.Mode, TargetScope: input.Scope,
		DurationMinutes: input.DurationMinutes, QuestionCount: input.QuestionCount, ShowResult: showResult,
		OpensAt: opensAt, ClosesAt: closesAt,
		Status: "open", CreatedAt: now, RandomPerStudent: isStructured && input.RandomPerStudent, ResultsApproved: test.Type == "pre_exam",
		Targets: make([]models.SessionGroup, 0, len(input.Targets)), Students: make([]models.SessionStudent, 0, len(students)), SectionQuotas: sectionQuotas, Test: *test,
	}
	if len(students) > 0 {
		if input.Scope == "student" {
			applyStudentTarget(session, students[0])
		}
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
		return nil, err
	}
	test, err = s.storage.TestFetch(ctx, test.ID)
	if err != nil {
		return nil, err
	}
	isGiaVariant := test.Type == "gia" && test.VariantSourceTestID > 0
	existingSession, err := s.storage.SessionFetch(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	structuredTest := existingSession.Test.VariantSourceTestID == 0 && len(existingSession.Test.SectionQuotas) > 0 && len(existingSession.SectionQuotas) > 0
	if structuredTest {
		test = &existingSession.Test
		isGiaVariant = false
		input.QuestionCount = existingSession.QuestionCount
		input.SectionQuotas = nil
	}
	showResult := test.Type == "current"
	now := time.Now().UTC()
	if (input.Mode != "self" && input.Mode != "supervised") || input.DurationMinutes < 1 || input.DurationMinutes > 600 ||
		!validSessionWindow(input.Mode, input.OpensAt, input.ClosesAt, status, now) ||
		(input.Scope != "course" && input.Scope != "groups" && input.Scope != "student") || status != "open" && status != "closed" ||
		(input.Scope != "groups" && len(input.Targets) > 0) || (input.Scope == "groups" && len(input.Targets) == 0) ||
		(input.Scope == "course" && len(input.StudentRecordBooks) > 0) ||
		(input.Scope == "student" && len(input.StudentRecordBooks) == 0 && strings.TrimSpace(input.RecordBook) == "") {
		return nil, utils.ErrInvalidTest
	}
	if input.QuestionCount < 1 || input.QuestionCount > int32(len(test.Questions)) {
		return nil, utils.ErrInvalidTest
	}
	if isGiaVariant && (input.QuestionCount != int32(len(test.Questions)) || len(input.SectionQuotas) > 0) {
		return nil, fmt.Errorf("%w: для варианта ГИА выдаётся весь сформированный набор вопросов", utils.ErrInvalidTest)
	}
	sectionQuotas, err := prepareSessionSectionQuotas(test.Questions, input.QuestionCount, input.SectionQuotas)
	if err != nil {
		return nil, err
	}
	if structuredTest {
		sectionQuotas = existingSession.SectionQuotas
	}
	if isExamType(test.Type) && input.Mode != "supervised" {
		return nil, fmt.Errorf("%w: экзаменационные тесты проводятся под контролем", utils.ErrInvalidTest)
	}
	var students []models.StudentProfile
	if input.Scope == "student" || input.Scope == "groups" && len(input.StudentRecordBooks) > 0 {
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
		if input.Scope == "student" {
			applyStudentTarget(updated, students[0])
		}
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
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
	if testType != "" && !validTestType(testType) {
		return nil, utils.ErrInvalidTest
	}
	if testType != "" {
		if err := s.requireTestResultsAccess(ctx, userID, testType); err != nil {
			return nil, err
		}
		sessions, err := s.storage.TestSessionsList(ctx, testType)
		if err != nil || testType != "current" {
			return sessions, err
		}
		return s.filterCurrentSessions(ctx, userID, sessions)
	}
	types, err := s.managedTestTypes(ctx, userID)
	if err != nil && !errors.Is(err, utils.ErrPermissionDenied) {
		return nil, err
	}
	if err != nil {
		types = nil
	}
	canApprove, permissionErr := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE)
	if permissionErr != nil {
		return nil, permissionErr
	}
	if canApprove && !containsString(types, "pre_exam") {
		types = append(types, "exam", "pre_exam", "gia")
	}
	if len(types) == 0 {
		return nil, err
	}
	var result []models.Session
	for _, kind := range types {
		sessions, err := s.storage.TestSessionsList(ctx, kind)
		if err != nil {
			return nil, err
		}
		if kind == "current" {
			sessions, err = s.filterCurrentSessions(ctx, userID, sessions)
			if err != nil {
				return nil, err
			}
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
	visible := make([]models.StudentSession, 0, len(sessions))
	for _, session := range sessions {
		if publicTestType(session.Session.Test.Type) {
			visible = append(visible, session)
		}
	}
	return visible, profile, nil
}

func publicTestType(kind string) bool { return kind == "exam" || kind == "pre_exam" || kind == "gia" }

func (s *TestService) publicAttemptProfile(ctx context.Context, recordBook string, attemptID int64) (models.StudentProfile, error) {
	profile, err := s.studentAccessProfile(ctx, recordBook)
	if err != nil {
		return models.StudentProfile{}, err
	}
	attempt, err := s.storage.AttemptFetch(ctx, attemptID)
	if err != nil {
		return models.StudentProfile{}, err
	}
	if attempt.UserID != profile.UserID || !publicTestType(attempt.Session.Test.Type) {
		return models.StudentProfile{}, utils.ErrPermissionDenied
	}
	return profile, nil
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
	test, err := s.storage.SessionTestFetch(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	if !publicTestType(test.Type) {
		return nil, utils.ErrPermissionDenied
	}
	attempt, err := s.storage.AttemptStart(ctx, sessionID, profile.UserID, profile.GroupCode, profile.FacultyCode, profile.Course, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	return s.hydrateAttemptImages(ctx, attempt)
}

func (s *TestService) PublicAttemptSubmit(ctx context.Context, recordBook string, attemptID int64, submitted []AnswerInput, autoSubmitted, screenshotDetected bool) (*models.Attempt, error) {
	profile, err := s.publicAttemptProfile(ctx, recordBook, attemptID)
	if err != nil {
		return nil, err
	}
	if attemptID <= 0 {
		return nil, utils.ErrAttemptNotFound
	}
	return s.AttemptSubmit(ctx, profile.UserID, attemptID, submitted, autoSubmitted, screenshotDetected)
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
	attempt, err := s.storage.AttemptStart(ctx, sessionID, userID, groupCode, facultyCode, course, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	return s.hydrateAttemptImages(ctx, attempt)
}

func (s *TestService) PublicAttemptAnswerSave(ctx context.Context, recordBook string, attemptID, questionID int64, optionIDs []int64) error {
	profile, err := s.publicAttemptProfile(ctx, recordBook, attemptID)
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
	if !containsInt64(attempt.QuestionIDs, questionID) {
		return utils.ErrInvalidAnswer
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
	if question == nil || isExamType(attempt.Session.Test.Type) && len(optionIDs) > 1 {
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

func (s *TestService) AttemptSubmit(ctx context.Context, userID, attemptID int64, _ []AnswerInput, autoSubmitted, screenshotDetected bool) (*models.Attempt, error) {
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
	completed, err := s.storage.CompleteAttempt(ctx, attemptID, userID, time.Now().UTC(), autoSubmitted, screenshotDetected)
	if err != nil {
		return nil, err
	}
	if screenshotDetected && attempt.Status == "in_progress" {
		s.log.WarnContext(ctx, "test attempt ended after browser screenshot signal", "attempt_id", attemptID, "user_id", userID)
	}
	return s.hydrateAttemptImages(ctx, completed)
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
	if test.Type == "current" {
		if err := s.requireTestAccess(ctx, userID, test); err != nil {
			return nil, 0, 0, 0, err
		}
	}
	statistics, err := s.storage.SessionStatistics(ctx, sessionID)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	if test.Type == "pre_exam" {
		normalizePreExamScores(statistics.Attempts)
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

func normalizePreExamScores(attempts []models.Attempt) {
	rawScore := func(attempt models.Attempt) float64 {
		if attempt.TotalCount <= 0 {
			return 0
		}
		return float64(attempt.CorrectCount) * 100 / float64(attempt.TotalCount)
	}
	best := 0.0
	for _, attempt := range attempts {
		if attempt.Status == "completed" && rawScore(attempt) > best {
			best = rawScore(attempt)
		}
	}
	for i := range attempts {
		attempt := &attempts[i]
		if attempt.Status != "completed" {
			continue
		}
		attempt.Session.Test.Type = "pre_exam"
		attempt.ScorePercent = 0
		if best > 0 {
			attempt.ScorePercent = rawScore(*attempt) * 100 / best
		}
	}
}

func (s *TestService) ApproveSessionResults(ctx context.Context, userID, sessionID int64) error {
	if sessionID <= 0 {
		return utils.ErrSessionNotFound
	}
	if err := s.mdm.MDMCheckPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE); err != nil {
		return err
	}
	test, err := s.storage.SessionTestFetch(ctx, sessionID)
	if err != nil {
		return err
	}
	if test.Type != "exam" && test.Type != "gia" {
		return utils.ErrInvalidTest
	}
	session, err := s.storage.SessionFetch(ctx, sessionID)
	if err != nil {
		return err
	}
	if !session.ShowResult {
		return utils.ErrInvalidTest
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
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
	if err := s.requireTestAccess(ctx, userID, test); err != nil {
		return err
	}
	return s.storage.SessionClose(ctx, sessionID)
}

func (s *TestService) requireTestManager(ctx context.Context, userID int64, testType string) error {
	if !validTestType(testType) {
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
	if isExamType(testType) {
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

func (s *TestService) requireTestAccess(ctx context.Context, userID int64, test *models.Test) error {
	if test == nil {
		return utils.ErrInvalidTest
	}
	if err := s.requireTestManager(ctx, userID, test.Type); err != nil {
		return err
	}
	if test.Type != "current" {
		return nil
	}
	global, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
	if err != nil || global {
		return err
	}
	sectors, err := s.mdm.MDMTeachingSectorIDs(ctx, userID)
	if err != nil {
		return err
	}
	if len(sectors) == 0 {
		return utils.ErrPermissionDenied
	}
	if len(test.TeachingSectorIDs) == 0 {
		// Old banks have no scope column data. Keep them private to their creator
		// until that creator saves them again with a resolved MDM department.
		if test.OwnerUserID == userID {
			return nil
		}
		return utils.ErrPermissionDenied
	}
	if !intersectsSectorIDs(test.TeachingSectorIDs, sectors) {
		return utils.ErrPermissionDenied
	}
	return nil
}

func (s *TestService) filterCurrentTests(ctx context.Context, userID int64, tests []models.Test) ([]models.Test, error) {
	global, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
	if err != nil || global {
		return tests, err
	}
	sectors, err := s.mdm.MDMTeachingSectorIDs(ctx, userID)
	if err != nil {
		return nil, err
	}
	filtered := make([]models.Test, 0, len(tests))
	for i := range tests {
		if len(tests[i].TeachingSectorIDs) == 0 && tests[i].OwnerUserID == userID || intersectsSectorIDs(tests[i].TeachingSectorIDs, sectors) {
			filtered = append(filtered, tests[i])
		}
	}
	return filtered, nil
}

func (s *TestService) filterCurrentSessions(ctx context.Context, userID int64, sessions []models.Session) ([]models.Session, error) {
	global, err := s.hasPermission(ctx, userID, enum.UserPermission_USER_PERMISSION_TEST_MANAGE)
	if err != nil || global {
		return sessions, err
	}
	sectors, err := s.mdm.MDMTeachingSectorIDs(ctx, userID)
	if err != nil {
		return nil, err
	}
	filtered := make([]models.Session, 0, len(sessions))
	for i := range sessions {
		test := &sessions[i].Test
		if len(test.TeachingSectorIDs) == 0 && test.OwnerUserID == userID || intersectsSectorIDs(test.TeachingSectorIDs, sectors) {
			filtered = append(filtered, sessions[i])
		}
	}
	return filtered, nil
}

func intersectsSectorIDs(left, right []int64) bool {
	seen := make(map[int64]struct{}, len(left))
	for _, id := range left {
		seen[id] = struct{}{}
	}
	for _, id := range right {
		if _, ok := seen[id]; ok {
			return true
		}
	}
	return false
}

func containsString(values []string, value string) bool {
	for _, item := range values {
		if item == value {
			return true
		}
	}
	return false
}

func containsInt64(values []int64, value int64) bool {
	for _, item := range values {
		if item == value {
			return true
		}
	}
	return false
}

func (s *TestService) requireTestResultsAccess(ctx context.Context, userID int64, testType string) error {
	if testType == "current" {
		return s.requireTestManager(ctx, userID, testType)
	}
	if !isExamType(testType) {
		return utils.ErrInvalidTest
	}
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
		return []string{"current", "exam", "pre_exam", "gia"}, nil
	}
	allowed := make([]string, 0, 2)
	for _, item := range []struct {
		name       string
		permission enum.UserPermission
	}{
		{name: "current", permission: enum.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE},
		{name: "pre_exam", permission: enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE},
	} {
		ok, err := s.hasPermission(ctx, userID, item.permission)
		if err != nil {
			return nil, err
		}
		if ok {
			allowed = append(allowed, item.name)
			if item.name == "pre_exam" {
				allowed = append(allowed, "exam", "gia")
			}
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
