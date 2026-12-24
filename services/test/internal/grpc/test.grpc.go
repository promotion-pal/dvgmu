package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/service"
	"dvgmu/test/internal/utils"
	enum "fesmu/contract/mdm/enum"
	entity "fesmu/contract/test/entity"
	servicepb "fesmu/contract/test/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type TestController struct {
	service      *service.TestService
	sharedSecret string
}

func NewTestController(testService *service.TestService, sharedSecret string) *TestController {
	return &TestController{service: testService, sharedSecret: sharedSecret}
}

func (c *TestController) TestSectionCopy(ctx context.Context, req *connect.Request[servicepb.TestSectionCopyRequest]) (*connect.Response[servicepb.TestSectionCopyResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	questions, err := c.service.CopySection(ctx, userID, req.Msg.GetSourceTestId(), req.Msg.GetSection())
	if err != nil {
		return nil, testError(err)
	}
	result := make([]*servicepb.TestQuestionInput, 0, len(questions))
	for _, question := range questions {
		item := &servicepb.TestQuestionInput{Prompt: question.Prompt, Section: question.Section, ImageFileIds: question.ImageFileIDs}
		for _, option := range question.Options {
			item.Options = append(item.Options, &servicepb.TestOptionInput{Text: option.Text, IsCorrect: option.IsCorrect})
		}
		result = append(result, item)
	}
	return connect.NewResponse(&servicepb.TestSectionCopyResponse{Questions: result}), nil
}

func (c *TestController) TestCreate(ctx context.Context, req *connect.Request[servicepb.TestCreateRequest]) (*connect.Response[servicepb.TestCreateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	input, err := testInput(req.Msg.GetTitle(), req.Msg.GetSubject(), req.Msg.GetDiscipline(), req.Msg.GetFaculty(), req.Msg.GetCourse(), req.Msg.GetExcellentFromPercent(), req.Msg.GetGoodFromPercent(), req.Msg.GetSatisfactoryFromPercent(), req.Msg.GetType(), req.Msg.GetQuestions())
	if err != nil {
		return nil, testError(err)
	}
	input.CloneSourceTestID = req.Msg.GetCloneSourceTestId()
	test, err := c.service.Create(ctx, userID, input)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestCreateResponse{Test: toProtoTest(test)}), nil
}

func (c *TestController) TestUpdate(ctx context.Context, req *connect.Request[servicepb.TestUpdateRequest]) (*connect.Response[servicepb.TestUpdateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	input, err := testInput(req.Msg.GetTitle(), req.Msg.GetSubject(), req.Msg.GetDiscipline(), req.Msg.GetFaculty(), req.Msg.GetCourse(), req.Msg.GetExcellentFromPercent(), req.Msg.GetGoodFromPercent(), req.Msg.GetSatisfactoryFromPercent(), req.Msg.GetType(), req.Msg.GetQuestions())
	if err != nil {
		return nil, testError(err)
	}
	test, err := c.service.Update(ctx, userID, req.Msg.GetTestId(), input)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestUpdateResponse{Test: toProtoTest(test)}), nil
}

func (c *TestController) TestStructureSave(ctx context.Context, req *connect.Request[servicepb.TestStructureSaveRequest]) (*connect.Response[servicepb.TestStructureSaveResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	test, err := c.service.SaveTestStructure(ctx, userID, req.Msg.GetTestId(), sectionQuotaInputs(req.Msg.GetSectionQuotas()))
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestStructureSaveResponse{Test: toProtoTestSummary(test)}), nil
}

func (c *TestController) TestDelete(ctx context.Context, req *connect.Request[servicepb.TestDeleteRequest]) (*connect.Response[servicepb.TestDeleteResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.Delete(ctx, userID, req.Msg.GetTestId()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestDeleteResponse{}), nil
}

func (c *TestController) TestArchive(ctx context.Context, req *connect.Request[servicepb.TestArchiveRequest]) (*connect.Response[servicepb.TestArchiveResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.ArchiveTest(ctx, userID, req.Msg.GetTestId(), req.Msg.GetArchived()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestArchiveResponse{}), nil
}

func (c *TestController) TestSessionArchive(ctx context.Context, req *connect.Request[servicepb.TestSessionArchiveRequest]) (*connect.Response[servicepb.TestSessionArchiveResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.ArchiveSession(ctx, userID, req.Msg.GetSessionId(), req.Msg.GetArchived()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestSessionArchiveResponse{}), nil
}

func (c *TestController) TestsList(ctx context.Context, req *connect.Request[servicepb.TestsListRequest]) (*connect.Response[servicepb.TestsListResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	testType, err := testType(req.Msg.GetType())
	if err != nil {
		return nil, testError(err)
	}
	tests, err := c.service.List(ctx, userID, testType)
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.TestsListResponse{Tests: make([]*entity.TestSummary, 0, len(tests))}
	for i := range tests {
		response.Tests = append(response.Tests, toProtoTestSummary(&tests[i]))
	}
	return connect.NewResponse(response), nil
}

func (c *TestController) TestFetch(ctx context.Context, req *connect.Request[servicepb.TestFetchRequest]) (*connect.Response[servicepb.TestFetchResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	test, err := c.service.Fetch(ctx, userID, req.Msg.GetTestId())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestFetchResponse{Test: toProtoTest(test)}), nil
}

func (c *TestController) TestImport(ctx context.Context, req *connect.Request[servicepb.TestImportRequest]) (*connect.Response[servicepb.TestImportResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	testKind, err := testType(req.Msg.GetType())
	if err != nil {
		return nil, testError(err)
	}
	questions, warnings, err := c.service.ImportDocument(ctx, userID, testKind, req.Msg.GetFilename(), req.Msg.GetContent())
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.TestImportResponse{Questions: make([]*servicepb.ImportedTestQuestion, 0, len(questions)), Warnings: warnings}
	for _, question := range questions {
		converted := &servicepb.ImportedTestQuestion{Prompt: question.Prompt, Section: question.Section, ImageFileIds: question.ImageFileIDs, Options: make([]*servicepb.TestOptionInput, 0, len(question.Options))}
		for _, image := range question.Images {
			converted.PreviewImages = append(converted.PreviewImages, &entity.TestImage{MimeType: image.MIME, Content: image.Content})
		}
		for _, option := range question.Options {
			converted.Options = append(converted.Options, &servicepb.TestOptionInput{Text: option.Text, IsCorrect: option.IsCorrect})
		}
		response.Questions = append(response.Questions, converted)
	}
	return connect.NewResponse(response), nil
}

func (c *TestController) TestImageUpload(ctx context.Context, req *connect.Request[servicepb.TestImageUploadRequest]) (*connect.Response[servicepb.TestImageUploadResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	kind, err := testType(req.Msg.GetType())
	if err != nil {
		return nil, testError(err)
	}
	file, err := c.service.UploadTestImage(ctx, userID, kind, req.Msg.GetFilename(), req.Msg.GetContent())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestImageUploadResponse{File: file}), nil
}

func (c *TestController) StudentLookupByRecordBook(ctx context.Context, req *connect.Request[servicepb.StudentLookupByRecordBookRequest]) (*connect.Response[servicepb.StudentLookupByRecordBookResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	student, err := c.service.StudentLookupByRecordBook(ctx, userID, req.Msg.GetTestId(), req.Msg.GetRecordBook())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.StudentLookupByRecordBookResponse{Student: toProtoStudentTarget(student)}), nil
}

func (c *TestController) TestSessionIssue(ctx context.Context, req *connect.Request[servicepb.TestSessionIssueRequest]) (*connect.Response[servicepb.TestSessionIssueResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	mode, err := sessionMode(req.Msg.GetMode())
	if err != nil {
		return nil, testError(err)
	}
	scope, err := sessionScope(req.Msg.GetTargetScope())
	if err != nil {
		return nil, testError(err)
	}
	opensAt, closesAt := req.Msg.GetOpensAt(), req.Msg.GetClosesAt()
	openTime, closeTime, err := sessionWindowTimes(mode, opensAt, closesAt)
	if err != nil {
		return nil, testError(utils.ErrInvalidTest)
	}
	showResult := req.Msg.GetShowResult()
	if req.Msg.ShowResult == nil {
		showResult = true
	}
	input := service.SessionInput{TestID: req.Msg.GetTestId(), Mode: mode, Scope: scope, DurationMinutes: req.Msg.GetDurationMinutes(), QuestionCount: req.Msg.GetQuestionCount(), ShowResult: &showResult, RecordBook: req.Msg.GetRecordBook(), StudentRecordBooks: req.Msg.GetStudentRecordBooks(), SectionQuotas: sectionQuotaInputs(req.Msg.GetSectionQuotas()), RandomPerStudent: req.Msg.GetRandomPerStudent(), OpensAt: openTime, ClosesAt: closeTime, Targets: make([]service.SessionTargetInput, 0, len(req.Msg.GetTargets()))}
	for _, target := range req.Msg.GetTargets() {
		if target == nil {
			return nil, testError(utils.ErrInvalidTest)
		}
		input.Targets = append(input.Targets, service.SessionTargetInput{
			GroupCode: target.GetGroupCode(), Faculty: target.GetFaculty(), Specialty: target.GetSpecialty(),
			Discipline: target.GetDiscipline(), Semester: target.GetSemester(),
		})
	}
	session, err := c.service.IssueSession(ctx, userID, input)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestSessionIssueResponse{Session: toProtoSession(session)}), nil
}

func (c *TestController) TestSessionUpdate(ctx context.Context, req *connect.Request[servicepb.TestSessionUpdateRequest]) (*connect.Response[servicepb.TestSessionUpdateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	mode, err := sessionMode(req.Msg.GetMode())
	if err != nil {
		return nil, testError(err)
	}
	scope, err := sessionScope(req.Msg.GetTargetScope())
	if err != nil {
		return nil, testError(err)
	}
	status, err := sessionStatusName(req.Msg.GetStatus())
	if err != nil {
		return nil, testError(err)
	}
	opensAt, closesAt := req.Msg.GetOpensAt(), req.Msg.GetClosesAt()
	openTime, closeTime, err := sessionWindowTimes(mode, opensAt, closesAt)
	if err != nil {
		return nil, testError(utils.ErrInvalidTest)
	}
	var showResult *bool
	if req.Msg.ShowResult != nil {
		value := req.Msg.GetShowResult()
		showResult = &value
	}
	input := service.SessionInput{Mode: mode, Scope: scope, DurationMinutes: req.Msg.GetDurationMinutes(), QuestionCount: req.Msg.GetQuestionCount(), ShowResult: showResult, RecordBook: req.Msg.GetRecordBook(), StudentRecordBooks: req.Msg.GetStudentRecordBooks(), SectionQuotas: sectionQuotaInputs(req.Msg.GetSectionQuotas()), OpensAt: openTime, ClosesAt: closeTime, Targets: make([]service.SessionTargetInput, 0, len(req.Msg.GetTargets()))}
	for _, target := range req.Msg.GetTargets() {
		if target == nil {
			return nil, testError(utils.ErrInvalidTest)
		}
		input.Targets = append(input.Targets, service.SessionTargetInput{GroupCode: target.GetGroupCode(), Faculty: target.GetFaculty(), Specialty: target.GetSpecialty(), Discipline: target.GetDiscipline(), Semester: target.GetSemester()})
	}
	session, err := c.service.UpdateSession(ctx, userID, req.Msg.GetSessionId(), input, status)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestSessionUpdateResponse{Session: toProtoSession(session)}), nil
}

func (c *TestController) TestSessionsList(ctx context.Context, req *connect.Request[servicepb.TestSessionsListRequest]) (*connect.Response[servicepb.TestSessionsListResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	testType, err := testType(req.Msg.GetType())
	if err != nil {
		return nil, testError(err)
	}
	sessions, err := c.service.SessionsList(ctx, userID, testType)
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.TestSessionsListResponse{Sessions: make([]*entity.TestSession, 0, len(sessions))}
	for i := range sessions {
		response.Sessions = append(response.Sessions, toProtoSession(&sessions[i]))
	}
	return connect.NewResponse(response), nil
}

func (c *TestController) StudentSessionsList(ctx context.Context, req *connect.Request[servicepb.StudentSessionsListRequest]) (*connect.Response[servicepb.StudentSessionsListResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	sessions, err := c.service.StudentSessionsList(ctx, userID)
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.StudentSessionsListResponse{Sessions: make([]*entity.StudentSession, 0, len(sessions))}
	for i := range sessions {
		response.Sessions = append(response.Sessions, toProtoStudentSession(&sessions[i]))
	}
	return connect.NewResponse(response), nil
}

func (c *TestController) PublicStudentSessionsList(ctx context.Context, req *connect.Request[servicepb.PublicStudentSessionsListRequest]) (*connect.Response[servicepb.PublicStudentSessionsListResponse], error) {
	sessions, student, err := c.service.PublicStudentSessionsList(ctx, req.Msg.GetRecordBook())
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.PublicStudentSessionsListResponse{
		Sessions: make([]*entity.StudentSession, 0, len(sessions)),
		Student:  toProtoPublicStudentProfile(student),
	}
	for i := range sessions {
		studentSession := sessions[i]
		studentSession.Session.Targets = nil
		response.Sessions = append(response.Sessions, toProtoStudentSession(&studentSession))
	}
	return connect.NewResponse(response), nil
}

func (c *TestController) PublicAttemptStart(ctx context.Context, req *connect.Request[servicepb.PublicAttemptStartRequest]) (*connect.Response[servicepb.AttemptStartResponse], error) {
	attempt, err := c.service.PublicAttemptStart(ctx, req.Msg.GetRecordBook(), req.Msg.GetSessionId(), req.Msg.GetRulesAccepted())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptStartResponse{Attempt: toProtoAttempt(attempt)}), nil
}

func (c *TestController) PublicAttemptAnswerSave(ctx context.Context, req *connect.Request[servicepb.PublicAttemptAnswerSaveRequest]) (*connect.Response[servicepb.AttemptAnswerSaveResponse], error) {
	if err := c.service.PublicAttemptAnswerSave(ctx, req.Msg.GetRecordBook(), req.Msg.GetAttemptId(), req.Msg.GetQuestionId(), req.Msg.GetOptionIds()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptAnswerSaveResponse{}), nil
}

func (c *TestController) PublicAttemptSubmit(ctx context.Context, req *connect.Request[servicepb.PublicAttemptSubmitRequest]) (*connect.Response[servicepb.AttemptSubmitResponse], error) {
	answers := make([]service.AnswerInput, 0, len(req.Msg.GetAnswers()))
	for _, answer := range req.Msg.GetAnswers() {
		if answer == nil {
			return nil, testError(utils.ErrInvalidAnswer)
		}
		answers = append(answers, service.AnswerInput{QuestionID: answer.GetQuestionId(), OptionID: answer.GetOptionId()})
	}
	attempt, err := c.service.PublicAttemptSubmit(ctx, req.Msg.GetRecordBook(), req.Msg.GetAttemptId(), answers, req.Msg.GetAutoSubmitted(), req.Msg.GetScreenshotDetected())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptSubmitResponse{Result: toProtoStudentAttemptResult(attempt)}), nil
}

func (c *TestController) AttemptStart(ctx context.Context, req *connect.Request[servicepb.AttemptStartRequest]) (*connect.Response[servicepb.AttemptStartResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	attempt, err := c.service.AttemptStart(ctx, userID, req.Msg.GetSessionId(), req.Msg.GetRulesAccepted())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptStartResponse{Attempt: toProtoAttempt(attempt)}), nil
}

func (c *TestController) AttemptAnswerSave(ctx context.Context, req *connect.Request[servicepb.AttemptAnswerSaveRequest]) (*connect.Response[servicepb.AttemptAnswerSaveResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.AttemptAnswerSave(ctx, userID, req.Msg.GetAttemptId(), req.Msg.GetQuestionId(), req.Msg.GetOptionIds()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptAnswerSaveResponse{}), nil
}

func (c *TestController) AttemptSubmit(ctx context.Context, req *connect.Request[servicepb.AttemptSubmitRequest]) (*connect.Response[servicepb.AttemptSubmitResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	answers := make([]service.AnswerInput, 0, len(req.Msg.GetAnswers()))
	for _, answer := range req.Msg.GetAnswers() {
		if answer == nil {
			return nil, testError(utils.ErrInvalidAnswer)
		}
		answers = append(answers, service.AnswerInput{QuestionID: answer.GetQuestionId(), OptionID: answer.GetOptionId()})
	}
	attempt, err := c.service.AttemptSubmit(ctx, userID, req.Msg.GetAttemptId(), answers, req.Msg.GetAutoSubmitted(), req.Msg.GetScreenshotDetected())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptSubmitResponse{Result: toProtoStudentAttemptResult(attempt)}), nil
}

func (c *TestController) SessionStatistics(ctx context.Context, req *connect.Request[servicepb.SessionStatisticsRequest]) (*connect.Response[servicepb.SessionStatisticsResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	statistics, started, completed, average, err := c.service.SessionStatistics(ctx, userID, req.Msg.GetSessionId())
	if err != nil {
		return nil, testError(err)
	}
	response := &entity.SessionStatistics{
		Session: toProtoSession(&statistics.Session), StartedCount: started, CompletedCount: completed,
		AverageScorePercent: average, Attempts: make([]*entity.SessionAttemptResult, 0, len(statistics.Attempts)),
	}
	for i := range statistics.Attempts {
		attempt := &statistics.Attempts[i]
		var duration int64
		if attempt.CompletedAt != nil {
			duration = int64(attempt.CompletedAt.Sub(attempt.StartedAt).Seconds())
		} else if attempt.Status == "in_progress" {
			duration = int64(time.Since(attempt.StartedAt).Seconds())
		}
		response.Attempts = append(response.Attempts, &entity.SessionAttemptResult{
			AttemptId: attempt.ID, UserId: attempt.UserID, GroupCode: attempt.GroupCode,
			Status: attemptStatus(attempt.Status), CorrectCount: attempt.CorrectCount,
			TotalCount: attempt.TotalCount, ScorePercent: attempt.ScorePercent, DurationSeconds: duration,
			QuestionAnswers: toProtoSessionQuestionAnswers(statistics.Session.Test.Questions, *attempt),
		})
	}
	response.QuestionAnalysis = toProtoSessionQuestionAnalysis(statistics.Session.Test.Questions, statistics.Attempts)
	if statistics.Session.Test.Type == "gia" {
		history, specialty, date, err := c.service.GiaStatementInfo(ctx, statistics)
		if err != nil {
			return nil, testError(err)
		}
		response.GiaSpecialty, response.GiaDate = specialty, date
		hasHistory := make(map[int64]bool)
		for _, result := range history {
			hasHistory[result.UserID] = true
			score := result.ScorePercent
			if result.TotalCount > 0 {
				score = float64(result.CorrectCount) * 100 / float64(result.TotalCount)
			}
			response.GiaHistory = append(response.GiaHistory, &entity.GiaResultHistory{
				UserId: result.UserID, ResultAt: timestamppb.New(result.ResultAt), ScorePercent: score,
			})
		}
		for _, attempt := range statistics.Attempts {
			if attempt.Status != "completed" || !hasHistory[attempt.UserID] {
				continue
			}
			at := attempt.StartedAt
			if attempt.CompletedAt != nil {
				at = *attempt.CompletedAt
			}
			score := attempt.ScorePercent
			if attempt.TotalCount > 0 {
				score = float64(attempt.CorrectCount) * 100 / float64(attempt.TotalCount)
			}
			response.GiaHistory = append(response.GiaHistory, &entity.GiaResultHistory{
				UserId: attempt.UserID, ResultAt: timestamppb.New(at), ScorePercent: score,
			})
		}
	}
	return connect.NewResponse(&servicepb.SessionStatisticsResponse{Statistics: response}), nil
}

func toProtoSessionQuestionAnswers(questions []models.Question, attempt models.Attempt) []*entity.SessionQuestionAnswer {
	questionsByID := make(map[int64]models.Question, len(questions))
	selectedByQuestion := make(map[int64]map[int64]struct{})
	for _, question := range questions {
		questionsByID[question.ID] = question
	}
	for _, answer := range attempt.Answers {
		if selectedByQuestion[answer.QuestionID] == nil {
			selectedByQuestion[answer.QuestionID] = make(map[int64]struct{})
		}
		selectedByQuestion[answer.QuestionID][answer.OptionID] = struct{}{}
	}
	result := make([]*entity.SessionQuestionAnswer, 0, len(attempt.QuestionIDs))
	for position, questionID := range attempt.QuestionIDs {
		question, exists := questionsByID[questionID]
		if !exists {
			continue
		}
		selected := selectedByQuestion[questionID]
		correctCount := 0
		correct := true
		options := make([]*entity.SessionAnswerOption, 0, len(question.Options))
		for _, option := range question.Options {
			if option.IsCorrect {
				correctCount++
				if _, ok := selected[option.ID]; !ok {
					correct = false
				}
			}
			_, isSelected := selected[option.ID]
			if isSelected && !option.IsCorrect {
				correct = false
			}
			options = append(options, &entity.SessionAnswerOption{
				OptionId: option.ID, Text: option.Text, Selected: isSelected, Correct: option.IsCorrect,
			})
		}
		correct = correct && correctCount > 0 && len(selected) == correctCount
		result = append(result, &entity.SessionQuestionAnswer{
			QuestionId: question.ID, Prompt: question.Prompt, Section: question.Section,
			Position: int32(position + 1), Options: options, Correct: correct,
		})
	}
	return result
}

func toProtoSessionQuestionAnalysis(questions []models.Question, attempts []models.Attempt) []*entity.SessionQuestionAnalysis {
	attemptCounts := make(map[int64]int32, len(questions))
	correctCounts := make(map[int64]int32, len(questions))
	selectedCounts := make(map[int64]map[int64]int32, len(questions))
	questionsByID := make(map[int64]models.Question, len(questions))
	for _, question := range questions {
		questionsByID[question.ID] = question
		selectedCounts[question.ID] = make(map[int64]int32, len(question.Options))
	}
	for _, attempt := range attempts {
		if attempt.Status != "completed" {
			continue
		}
		selectedByQuestion := make(map[int64]map[int64]struct{})
		for _, answer := range attempt.Answers {
			if selectedByQuestion[answer.QuestionID] == nil {
				selectedByQuestion[answer.QuestionID] = make(map[int64]struct{})
			}
			selectedByQuestion[answer.QuestionID][answer.OptionID] = struct{}{}
		}
		for _, questionID := range attempt.QuestionIDs {
			question, exists := questionsByID[questionID]
			if !exists {
				continue
			}
			attemptCounts[questionID]++
			selected := selectedByQuestion[questionID]
			correctCount := 0
			correct := true
			for _, option := range question.Options {
				if option.IsCorrect {
					correctCount++
					if _, ok := selected[option.ID]; !ok {
						correct = false
					}
				}
				if _, ok := selected[option.ID]; ok {
					selectedCounts[questionID][option.ID]++
					if !option.IsCorrect {
						correct = false
					}
				}
			}
			if correct && correctCount > 0 && len(selected) == correctCount {
				correctCounts[questionID]++
			}
		}
	}
	result := make([]*entity.SessionQuestionAnalysis, 0, len(questions))
	for _, question := range questions {
		attemptCount := attemptCounts[question.ID]
		correctCount := correctCounts[question.ID]
		correctPercent := 0.0
		if attemptCount > 0 {
			correctPercent = float64(correctCount) * 100 / float64(attemptCount)
		}
		options := make([]*entity.SessionQuestionOptionAnalysis, 0, len(question.Options))
		for _, option := range question.Options {
			selectedCount := selectedCounts[question.ID][option.ID]
			selectedPercent := 0.0
			if attemptCount > 0 {
				selectedPercent = float64(selectedCount) * 100 / float64(attemptCount)
			}
			options = append(options, &entity.SessionQuestionOptionAnalysis{
				OptionId: option.ID, Text: option.Text, Correct: option.IsCorrect,
				SelectedCount: selectedCount, SelectedPercent: selectedPercent,
			})
		}
		result = append(result, &entity.SessionQuestionAnalysis{
			QuestionId: question.ID, Prompt: question.Prompt, Section: question.Section,
			Position: question.Position, AttemptCount: attemptCount, CorrectCount: correctCount,
			CorrectPercent: correctPercent, Options: options,
		})
	}
	return result
}

func (c *TestController) AttemptReset(ctx context.Context, req *connect.Request[servicepb.AttemptResetRequest]) (*connect.Response[servicepb.AttemptResetResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.ResetCompletedAttempt(ctx, userID, req.Msg.GetSessionId(), req.Msg.GetUserId()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptResetResponse{}), nil
}

func (c *TestController) SessionClose(ctx context.Context, req *connect.Request[servicepb.SessionCloseRequest]) (*connect.Response[servicepb.SessionCloseResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.SessionClose(ctx, userID, req.Msg.GetSessionId()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.SessionCloseResponse{}), nil
}

func (c *TestController) SessionResultsApprove(ctx context.Context, req *connect.Request[servicepb.SessionResultsApproveRequest]) (*connect.Response[servicepb.SessionResultsApproveResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.ApproveSessionResults(ctx, userID, req.Msg.GetSessionId()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.SessionResultsApproveResponse{}), nil
}

func (c *TestController) authenticatedUserID(header http.Header) (int64, error) {
	if c.sharedSecret == "" || subtle.ConstantTimeCompare([]byte(header.Get("X-Gateway-Secret")), []byte(c.sharedSecret)) != 1 {
		return 0, connect.NewError(connect.CodeUnauthenticated, utils.ErrGatewayIdentityRequired)
	}
	userID, err := strconv.ParseInt(header.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || userID <= 0 {
		return 0, connect.NewError(connect.CodeUnauthenticated, utils.ErrUserIDRequired)
	}
	return userID, nil
}

func testInput(title, subject string, discipline entity.TestDiscipline, faculty enum.UserStudentFaculty, course enum.UserStudentCourse, excellentFrom, goodFrom, satisfactoryFrom int32, kind entity.TestType, questions []*servicepb.TestQuestionInput) (service.TestInput, error) {
	testKind, err := testType(kind)
	if err != nil || testKind == "" {
		return service.TestInput{}, utils.ErrInvalidTest
	}
	disciplineName, err := testDisciplineName(discipline)
	if err != nil {
		return service.TestInput{}, err
	}
	input := service.TestInput{
		Title: title, Subject: subject, Discipline: disciplineName, FacultyCode: int32(faculty),
		Course: int32(course), ExcellentFromPercent: excellentFrom, GoodFromPercent: goodFrom, SatisfactoryFromPercent: satisfactoryFrom,
		Type:      testKind,
		Questions: make([]service.QuestionInput, 0, len(questions)),
	}
	for _, question := range questions {
		if question == nil {
			return service.TestInput{}, utils.ErrInvalidTest
		}
		item := service.QuestionInput{Prompt: question.GetPrompt(), Section: question.GetSection(), ImageFileIDs: question.GetImageFileIds(), Options: make([]service.OptionInput, 0, len(question.GetOptions()))}
		for _, option := range question.GetOptions() {
			if option == nil {
				return service.TestInput{}, utils.ErrInvalidTest
			}
			item.Options = append(item.Options, service.OptionInput{Text: option.GetText(), IsCorrect: option.GetIsCorrect()})
		}
		input.Questions = append(input.Questions, item)
	}
	return input, nil
}

func sectionQuotaInputs(quotas []*entity.SectionQuestionQuota) []service.SessionSectionQuotaInput {
	result := make([]service.SessionSectionQuotaInput, 0, len(quotas))
	for _, quota := range quotas {
		if quota == nil {
			continue
		}
		result = append(result, service.SessionSectionQuotaInput{Section: quota.GetSection(), QuestionCount: quota.GetQuestionCount()})
	}
	return result
}

func testDisciplineName(value entity.TestDiscipline) (string, error) {
	switch value {
	case entity.TestDiscipline_TEST_DISCIPLINE_UNSPECIFIED:
		return "", nil
	case entity.TestDiscipline_TEST_DISCIPLINE_ANATOMY:
		return "anatomy", nil
	case entity.TestDiscipline_TEST_DISCIPLINE_PATHOPHYSIOLOGY:
		return "pathophysiology", nil
	case entity.TestDiscipline_TEST_DISCIPLINE_PHYSIOLOGY:
		return "physiology", nil
	case entity.TestDiscipline_TEST_DISCIPLINE_PEDAGOGY:
		return "pedagogy", nil
	default:
		return "", utils.ErrInvalidTest
	}
}

func testDisciplineProto(value string) entity.TestDiscipline {
	switch value {
	case "anatomy":
		return entity.TestDiscipline_TEST_DISCIPLINE_ANATOMY
	case "pathophysiology":
		return entity.TestDiscipline_TEST_DISCIPLINE_PATHOPHYSIOLOGY
	case "physiology":
		return entity.TestDiscipline_TEST_DISCIPLINE_PHYSIOLOGY
	case "pedagogy":
		return entity.TestDiscipline_TEST_DISCIPLINE_PEDAGOGY
	default:
		return entity.TestDiscipline_TEST_DISCIPLINE_UNSPECIFIED
	}
}

func testType(kind entity.TestType) (string, error) {
	switch kind {
	case entity.TestType_TEST_TYPE_UNSPECIFIED:
		return "", nil
	case entity.TestType_TEST_TYPE_CURRENT:
		return "current", nil
	case entity.TestType_TEST_TYPE_EXAM:
		return "exam", nil
	case entity.TestType_TEST_TYPE_PRE_EXAM:
		return "pre_exam", nil
	case entity.TestType_TEST_TYPE_GIA:
		return "gia", nil
	default:
		return "", utils.ErrInvalidTest
	}
}

func sessionScopeProto(value string) entity.SessionScope {
	if value == "course" {
		return entity.SessionScope_SESSION_SCOPE_COURSE
	}
	if value == "groups" {
		return entity.SessionScope_SESSION_SCOPE_GROUPS
	}
	if value == "student" {
		return entity.SessionScope_SESSION_SCOPE_STUDENT
	}
	return entity.SessionScope_SESSION_SCOPE_UNSPECIFIED
}

func sessionScope(value entity.SessionScope) (string, error) {
	switch value {
	case entity.SessionScope_SESSION_SCOPE_UNSPECIFIED:
		return "", nil
	case entity.SessionScope_SESSION_SCOPE_COURSE:
		return "course", nil
	case entity.SessionScope_SESSION_SCOPE_GROUPS:
		return "groups", nil
	case entity.SessionScope_SESSION_SCOPE_STUDENT:
		return "student", nil
	default:
		return "", utils.ErrInvalidTest
	}
}

func sessionMode(mode entity.SessionMode) (string, error) {
	switch mode {
	case entity.SessionMode_SESSION_MODE_SELF:
		return "self", nil
	case entity.SessionMode_SESSION_MODE_SUPERVISED:
		return "supervised", nil
	default:
		return "", utils.ErrInvalidTest
	}
}

func sessionWindowTimes(mode string, opensAt, closesAt *timestamppb.Timestamp) (time.Time, time.Time, error) {
	if mode == "self" && opensAt == nil && closesAt == nil {
		return time.Time{}, time.Time{}, nil
	}
	if mode != "supervised" || opensAt == nil || closesAt == nil || opensAt.CheckValid() != nil || closesAt.CheckValid() != nil {
		return time.Time{}, time.Time{}, utils.ErrInvalidTest
	}
	return opensAt.AsTime(), closesAt.AsTime(), nil
}

func testTypeProto(kind string) entity.TestType {
	switch kind {
	case "current":
		return entity.TestType_TEST_TYPE_CURRENT
	case "exam":
		return entity.TestType_TEST_TYPE_EXAM
	case "pre_exam":
		return entity.TestType_TEST_TYPE_PRE_EXAM
	case "gia":
		return entity.TestType_TEST_TYPE_GIA
	default:
		return entity.TestType_TEST_TYPE_UNSPECIFIED
	}
}

func toProtoTest(test *models.Test) *entity.Test {
	result := &entity.Test{
		Id: test.ID, OwnerUserId: test.OwnerUserID, Title: test.Title, Subject: test.Subject,
		Type: testTypeProto(test.Type), Discipline: testDisciplineProto(test.Discipline), Faculty: enum.UserStudentFaculty(test.FacultyCode), Course: enum.UserStudentCourse(test.Course),
		ExcellentFromPercent: test.ExcellentFromPercent, GoodFromPercent: test.GoodFromPercent, SatisfactoryFromPercent: test.SatisfactoryFromPercent,
		Archived: test.Archived, VariantSourceTestId: test.VariantSourceTestID, SectionQuotas: protoSectionQuotas(test.SectionQuotas),
		CreatedAt: timestamppb.New(test.CreatedAt), UpdatedAt: timestamppb.New(test.UpdatedAt),
		Questions: make([]*entity.TestQuestion, 0, len(test.Questions)),
	}
	for i := range test.Questions {
		question := &test.Questions[i]
		item := &entity.TestQuestion{Id: question.ID, Position: question.Position, Prompt: utils.StripQuestionNumbering(question.Prompt), Section: question.Section, ImageFileIds: question.ImageFileIDs, Options: make([]*entity.TestOption, 0, len(question.Options))}
		for j := range question.Options {
			option := &question.Options[j]
			item.Options = append(item.Options, &entity.TestOption{Id: option.ID, Position: option.Position, Text: option.Text, IsCorrect: option.IsCorrect})
		}
		result.Questions = append(result.Questions, item)
	}
	return result
}

func toProtoTestSummary(test *models.Test) *entity.TestSummary {
	return &entity.TestSummary{
		Id: test.ID, OwnerUserId: test.OwnerUserID, Title: test.Title, Subject: test.Subject,
		Type: testTypeProto(test.Type), Discipline: testDisciplineProto(test.Discipline), Faculty: enum.UserStudentFaculty(test.FacultyCode), Course: enum.UserStudentCourse(test.Course), QuestionCount: testQuestionCount(test),
		ExcellentFromPercent: test.ExcellentFromPercent, GoodFromPercent: test.GoodFromPercent, SatisfactoryFromPercent: test.SatisfactoryFromPercent,
		Archived: test.Archived, VariantSourceTestId: test.VariantSourceTestID, SectionQuotas: protoSectionQuotas(test.SectionQuotas),
		CreatedAt: timestamppb.New(test.CreatedAt), UpdatedAt: timestamppb.New(test.UpdatedAt),
	}
}

func protoSectionQuotas(quotas []models.SectionQuestionQuota) []*entity.SectionQuestionQuota {
	result := make([]*entity.SectionQuestionQuota, 0, len(quotas))
	for _, quota := range quotas {
		result = append(result, &entity.SectionQuestionQuota{Section: quota.Section, QuestionCount: quota.QuestionCount})
	}
	return result
}

func toProtoSession(session *models.Session) *entity.TestSession {
	questionCount := session.QuestionCount
	if questionCount == 0 {
		questionCount = testQuestionCount(&session.Test)
	}
	result := &entity.TestSession{
		Id: session.ID, TestId: session.TestID, TestTitle: session.Test.Title, Subject: session.Test.Subject,
		Type: testTypeProto(session.Test.Type), Discipline: testDisciplineProto(session.Test.Discipline), Faculty: enum.UserStudentFaculty(session.Test.FacultyCode), Course: enum.UserStudentCourse(session.Test.Course), TargetScope: sessionScopeProto(session.TargetScope), QuestionCount: questionCount,
		ExcellentFromPercent: session.Test.ExcellentFromPercent, GoodFromPercent: session.Test.GoodFromPercent, SatisfactoryFromPercent: session.Test.SatisfactoryFromPercent,
		DurationMinutes: session.DurationMinutes, Mode: sessionModeProto(session.Mode),
		Status: sessionStatus(session.Status), CreatedAt: timestamppb.New(session.CreatedAt),
		OpensAt: timestampOrNil(session.OpensAt), ClosesAt: timestampOrNil(session.ClosesAt), ShowResult: session.ShowResult, Archived: session.Archived,
		RandomPerStudent: session.RandomPerStudent, ResultsApproved: session.ResultsApproved || session.Test.Type == "pre_exam", VariantTestIds: session.Test.SessionVariantIDs, VariantTestTitles: session.Test.SessionVariantTitles,
		Targets:       make([]*entity.SessionTarget, 0, len(session.Targets)),
		Students:      make([]*entity.SessionStudentTarget, 0, len(session.Students)),
		SectionQuotas: make([]*entity.SectionQuestionQuota, 0, len(session.SectionQuotas)),
	}
	if session.Test.Type == "gia" && session.Test.VariantSourceTestID > 0 && len(result.VariantTestIds) == 0 {
		result.VariantTestIds = []int64{session.Test.ID}
		result.VariantTestTitles = []string{session.Test.Title}
	}
	if session.StudentUserID > 0 {
		result.Student = toProtoStudentTarget(models.StudentProfile{
			UserID: session.StudentUserID, FullName: session.StudentFullName, RecordBook: session.StudentRecordBook,
			GroupCode: session.StudentGroupCode, Faculty: session.StudentFaculty, FacultyCode: session.StudentFacultyCode,
			Course: session.StudentCourse, EducationForm: session.StudentEducationForm, AdmissionYear: session.StudentAdmissionYear,
		})
	}
	for i := range session.Students {
		student := &session.Students[i]
		result.Students = append(result.Students, toProtoStudentTarget(models.StudentProfile{
			UserID: student.UserID, FullName: student.FullName, RecordBook: student.RecordBook,
			GroupCode: student.GroupCode, Faculty: student.Faculty, FacultyCode: student.FacultyCode,
			Course: student.Course, EducationForm: student.EducationForm, AdmissionYear: student.AdmissionYear,
		}))
	}
	for i := range session.SectionQuotas {
		quota := &session.SectionQuotas[i]
		result.SectionQuotas = append(result.SectionQuotas, &entity.SectionQuestionQuota{Section: quota.Section, QuestionCount: quota.QuestionCount})
	}
	for i := range session.Targets {
		target := &session.Targets[i]
		result.Targets = append(result.Targets, &entity.SessionTarget{
			Id: target.ID, GroupCode: target.GroupCode, Faculty: target.Faculty, Specialty: target.Specialty,
			Discipline: target.Discipline, Semester: target.Semester,
		})
	}
	return result
}

func testQuestionCount(test *models.Test) int32 {
	if test.QuestionCount > 0 {
		return test.QuestionCount
	}
	return int32(len(test.Questions))
}

func toProtoStudentTarget(student models.StudentProfile) *entity.SessionStudentTarget {
	return &entity.SessionStudentTarget{
		UserId: student.UserID, FullName: student.FullName, RecordBook: student.RecordBook, GroupCode: student.GroupCode,
		Faculty: student.Faculty, FacultyCode: enum.UserStudentFaculty(student.FacultyCode),
		Course: enum.UserStudentCourse(student.Course), EducationForm: student.EducationForm, AdmissionYear: student.AdmissionYear,
	}
}

func toProtoPublicStudentProfile(student models.StudentProfile) *entity.PublicStudentProfile {
	return &entity.PublicStudentProfile{
		FullName: student.FullName, RecordBook: student.RecordBook, GroupCode: student.GroupCode,
		Faculty: student.Faculty, FacultyCode: enum.UserStudentFaculty(student.FacultyCode),
		Course: enum.UserStudentCourse(student.Course), EducationForm: student.EducationForm, AdmissionYear: student.AdmissionYear,
	}
}

func sessionModeProto(mode string) entity.SessionMode {
	if mode == "self" {
		return entity.SessionMode_SESSION_MODE_SELF
	}
	if mode == "supervised" {
		return entity.SessionMode_SESSION_MODE_SUPERVISED
	}
	return entity.SessionMode_SESSION_MODE_UNSPECIFIED
}

func sessionStatus(status string) entity.SessionStatus {
	if status == "open" {
		return entity.SessionStatus_SESSION_STATUS_OPEN
	}
	if status == "closed" {
		return entity.SessionStatus_SESSION_STATUS_CLOSED
	}
	return entity.SessionStatus_SESSION_STATUS_UNSPECIFIED
}

func sessionStatusName(status entity.SessionStatus) (string, error) {
	switch status {
	case entity.SessionStatus_SESSION_STATUS_OPEN:
		return "open", nil
	case entity.SessionStatus_SESSION_STATUS_CLOSED:
		return "closed", nil
	default:
		return "", utils.ErrInvalidTest
	}
}

func attemptStatus(status string) entity.AttemptStatus {
	switch status {
	case "in_progress":
		return entity.AttemptStatus_ATTEMPT_STATUS_IN_PROGRESS
	case "completed":
		return entity.AttemptStatus_ATTEMPT_STATUS_COMPLETED
	case "expired":
		return entity.AttemptStatus_ATTEMPT_STATUS_EXPIRED
	default:
		return entity.AttemptStatus_ATTEMPT_STATUS_UNSPECIFIED
	}
}

func toProtoStudentSession(studentSession *models.StudentSession) *entity.StudentSession {
	result := &entity.StudentSession{Session: toProtoSession(&studentSession.Session)}
	result.Session.ShowResult = studentSession.Session.StudentResultsPublished()
	result.Session.ResultsApproved = false
	if studentSession.Attempt != nil {
		result.AttemptStatus = attemptStatus(studentSession.Attempt.Status)
		result.AttemptId = studentSession.Attempt.ID
		result.StartedAt = timestamppb.New(studentSession.Attempt.StartedAt)
		result.CompletedAt = timestampOrNil(studentSession.Attempt.CompletedAt)
		if studentSession.Session.StudentResultsPublished() && studentSession.Attempt.Status == "completed" {
			result.Result = toProtoStudentAttemptResult(&models.Attempt{ID: studentSession.Attempt.ID, Status: studentSession.Attempt.Status, CorrectCount: studentSession.Attempt.CorrectCount, TotalCount: studentSession.Attempt.TotalCount, ScorePercent: studentSession.Attempt.ScorePercent, CompletedAt: studentSession.Attempt.CompletedAt, Session: studentSession.Session})
		}
	}
	return result
}

func toProtoStudentAttemptResult(attempt *models.Attempt) *entity.AttemptResult {
	result := &entity.AttemptResult{AttemptId: attempt.ID, CompletedAt: timestampOrNil(attempt.CompletedAt)}
	if attempt.Status == "completed" && attempt.Session.StudentResultsPublished() {
		result.CorrectCount = attempt.CorrectCount
		result.TotalCount = attempt.TotalCount
		result.ScorePercent = attempt.ScorePercent
	}
	return result
}

func toProtoAttempt(attempt *models.Attempt) *entity.Attempt {
	questions := attempt.Session.Test.Questions
	result := &entity.Attempt{
		Id: attempt.ID, SessionId: attempt.SessionID, Status: attemptStatus(attempt.Status),
		StartedAt: timestamppb.New(attempt.StartedAt), DurationSeconds: attempt.DurationMinutes * 60,
		DeadlineAt: timestamppb.New(attempt.StartedAt.Add(time.Duration(attempt.DurationMinutes) * time.Minute)), ServerTime: timestamppb.Now(),
		Questions: make([]*entity.AttemptQuestion, 0, len(questions)),
		Answers:   make([]*entity.AttemptAnswer, 0, len(attempt.Answers)),
	}
	for i := range attempt.Answers {
		answer := &attempt.Answers[i]
		result.Answers = append(result.Answers, &entity.AttemptAnswer{QuestionId: answer.QuestionID, OptionId: answer.OptionID})
	}
	for i := range questions {
		question := &questions[i]
		item := &entity.AttemptQuestion{Id: question.ID, Position: question.Position, Prompt: utils.StripQuestionNumbering(question.Prompt), Section: question.Section, Options: make([]*entity.AttemptOption, 0, len(question.Options)), Images: make([]*entity.TestImage, 0, len(question.Images))}
		for _, image := range question.Images {
			item.Images = append(item.Images, &entity.TestImage{MimeType: image.MIME, Content: image.Content})
		}
		for j := range question.Options {
			option := &question.Options[j]
			item.Options = append(item.Options, &entity.AttemptOption{Id: option.ID, Position: option.Position, Text: option.Text})
		}
		result.Questions = append(result.Questions, item)
	}
	return result
}

func timestampOrNil(value *time.Time) *timestamppb.Timestamp {
	if value == nil {
		return nil
	}
	return timestamppb.New(*value)
}

func testError(err error) error {
	switch {
	case errors.Is(err, utils.ErrGatewayIdentityRequired), errors.Is(err, utils.ErrUserIDRequired):
		return connect.NewError(connect.CodeUnauthenticated, err)
	case errors.Is(err, utils.ErrPermissionDenied), errors.Is(err, utils.ErrSessionNotAssigned), errors.Is(err, utils.ErrStudentProfileRequired):
		return connect.NewError(connect.CodePermissionDenied, err)
	case errors.Is(err, utils.ErrTestNotFound), errors.Is(err, utils.ErrSessionNotFound), errors.Is(err, utils.ErrAttemptNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, utils.ErrInvalidTest), errors.Is(err, utils.ErrInvalidImport), errors.Is(err, utils.ErrInvalidAnswer), errors.Is(err, utils.ErrInvalidRecordBook), errors.Is(err, utils.ErrRulesNotAccepted):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, utils.ErrImportTooLarge):
		return connect.NewError(connect.CodeResourceExhausted, err)
	case errors.Is(err, utils.ErrTestHasSessions), errors.Is(err, utils.ErrSessionClosed), errors.Is(err, utils.ErrSessionNotOpen), errors.Is(err, utils.ErrAttemptAlreadyExists), errors.Is(err, utils.ErrAttemptCompleted), errors.Is(err, utils.ErrAttemptExpired), errors.Is(err, utils.ErrAttemptNotCompleted), errors.Is(err, utils.ErrAttemptTimeRemaining), errors.Is(err, utils.ErrUnansweredQuestions):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	default:
		return connect.NewError(connect.CodeInternal, err)
	}
}

func (c *TestController) TestQuestionDocumentGenerate(ctx context.Context, req *connect.Request[servicepb.TestQuestionDocumentGenerateRequest]) (*connect.Response[servicepb.TestDocumentGenerateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	file, err := c.service.GenerateTestQuestionDocument(ctx, userID, req.Msg.GetTestId())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestDocumentGenerateResponse{File: file}), nil
}
func (c *TestController) SessionResultsDocumentGenerate(ctx context.Context, req *connect.Request[servicepb.SessionDocumentGenerateRequest]) (*connect.Response[servicepb.TestDocumentGenerateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	file, err := c.service.GenerateSessionResultsDocument(ctx, userID, req.Msg.GetSessionId(), req.Msg.GetGroupCode())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestDocumentGenerateResponse{File: file}), nil
}
func (c *TestController) ExamStatementDocumentGenerate(ctx context.Context, req *connect.Request[servicepb.SessionDocumentGenerateRequest]) (*connect.Response[servicepb.TestDocumentGenerateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	file, err := c.service.GenerateExamStatementDocument(ctx, userID, req.Msg.GetSessionId(), req.Msg.GetGroupCode())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestDocumentGenerateResponse{File: file}), nil
}

func (c *TestController) TeachingAssignmentsList(ctx context.Context, req *connect.Request[servicepb.TeachingAssignmentsListRequest]) (*connect.Response[servicepb.TeachingAssignmentsListResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	sectors, assignments, err := c.service.TeachingAssignments(ctx, userID)
	if err != nil {
		return nil, testError(err)
	}
	result := &servicepb.TeachingAssignmentsListResponse{}
	for id, name := range sectors {
		result.Sectors = append(result.Sectors, &servicepb.TeachingSector{Id: id, Name: name})
	}
	sort.Slice(result.Sectors, func(i, j int) bool { return result.Sectors[i].Name < result.Sectors[j].Name })
	for _, row := range assignments {
		result.Assignments = append(result.Assignments, &servicepb.TeachingAssignment{Subject: row.Subject, SectorIds: row.SectorIDs})
	}
	return connect.NewResponse(result), nil
}

func (c *TestController) TeachingAssignmentSave(ctx context.Context, req *connect.Request[servicepb.TeachingAssignmentSaveRequest]) (*connect.Response[servicepb.TeachingAssignmentSaveResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.SaveTeachingAssignment(ctx, userID, req.Msg.GetSubject(), req.Msg.GetSectorIds()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TeachingAssignmentSaveResponse{}), nil
}

func (c *TestController) TeachingSubjectsList(ctx context.Context, req *connect.Request[servicepb.TeachingSubjectsListRequest]) (*connect.Response[servicepb.TeachingSubjectsListResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	subjects, err := c.service.TeachingSubjects(ctx, userID)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TeachingSubjectsListResponse{Subjects: subjects}), nil
}
