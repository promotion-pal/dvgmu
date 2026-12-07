package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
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

func (c *TestController) TestCreate(ctx context.Context, req *connect.Request[servicepb.TestCreateRequest]) (*connect.Response[servicepb.TestCreateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	input, err := testInput(req.Msg.GetTitle(), req.Msg.GetSubject(), req.Msg.GetDiscipline(), req.Msg.GetFaculty(), req.Msg.GetCourse(), req.Msg.GetExcellentFromPercent(), req.Msg.GetGoodFromPercent(), req.Msg.GetSatisfactoryFromPercent(), req.Msg.GetType(), req.Msg.GetExamKind(), req.Msg.GetQuestions())
	if err != nil {
		return nil, testError(err)
	}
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
	input, err := testInput(req.Msg.GetTitle(), req.Msg.GetSubject(), req.Msg.GetDiscipline(), req.Msg.GetFaculty(), req.Msg.GetCourse(), req.Msg.GetExcellentFromPercent(), req.Msg.GetGoodFromPercent(), req.Msg.GetSatisfactoryFromPercent(), req.Msg.GetType(), req.Msg.GetExamKind(), req.Msg.GetQuestions())
	if err != nil {
		return nil, testError(err)
	}
	test, err := c.service.Update(ctx, userID, req.Msg.GetTestId(), input)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.TestUpdateResponse{Test: toProtoTest(test)}), nil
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

func (c *TestController) BanksList(ctx context.Context, req *connect.Request[servicepb.BanksListRequest]) (*connect.Response[servicepb.BanksListResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	list, err := c.service.BanksList(ctx, userID)
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.BanksListResponse{Banks: make([]*entity.TestBank, 0, len(list.Banks)), Variants: make([]*entity.TestBankVariant, 0, len(list.Variants))}
	for i := range list.Banks {
		response.Banks = append(response.Banks, toProtoBank(&list.Banks[i]))
	}
	for i := range list.Variants {
		response.Variants = append(response.Variants, toProtoBankVariant(&list.Variants[i]))
	}
	return connect.NewResponse(response), nil
}

func (c *TestController) BankSave(ctx context.Context, req *connect.Request[servicepb.BankSaveRequest]) (*connect.Response[servicepb.BankSaveResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	input, err := bankInput(req.Msg.GetBank())
	if err != nil {
		return nil, testError(err)
	}
	bank, err := c.service.BankSave(ctx, userID, input)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.BankSaveResponse{Bank: toProtoBank(bank)}), nil
}

func (c *TestController) BankDelete(ctx context.Context, req *connect.Request[servicepb.BankDeleteRequest]) (*connect.Response[servicepb.BankDeleteResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.service.BankDelete(ctx, userID, req.Msg.GetBankId(), req.Msg.GetRevision()); err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.BankDeleteResponse{}), nil
}

func (c *TestController) BankGenerate(ctx context.Context, req *connect.Request[servicepb.BankGenerateRequest]) (*connect.Response[servicepb.BankGenerateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	variants, err := c.service.BankGenerate(ctx, userID, req.Msg.GetBankId(), req.Msg.GetRevision())
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.BankGenerateResponse{Variants: make([]*entity.TestBankVariant, 0, len(variants))}
	for i := range variants {
		response.Variants = append(response.Variants, toProtoBankVariant(&variants[i]))
	}
	return connect.NewResponse(response), nil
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
	input := service.SessionInput{TestID: req.Msg.GetTestId(), Mode: mode, Scope: scope, DurationMinutes: req.Msg.GetDurationMinutes(), QuestionCount: req.Msg.GetQuestionCount(), OpensAt: openTime, ClosesAt: closeTime, Targets: make([]service.SessionTargetInput, 0, len(req.Msg.GetTargets()))}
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
	input := service.SessionInput{Mode: mode, Scope: scope, DurationMinutes: req.Msg.GetDurationMinutes(), QuestionCount: req.Msg.GetQuestionCount(), OpensAt: openTime, ClosesAt: closeTime, Targets: make([]service.SessionTargetInput, 0, len(req.Msg.GetTargets()))}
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
	sessions, err := c.service.PublicStudentSessionsList(ctx, req.Msg.GetRecordBook())
	if err != nil {
		return nil, testError(err)
	}
	response := &servicepb.PublicStudentSessionsListResponse{Sessions: make([]*entity.StudentSession, 0, len(sessions))}
	for i := range sessions {
		studentSession := sessions[i]
		studentSession.Session.Targets = nil
		response.Sessions = append(response.Sessions, toProtoStudentSession(&studentSession))
	}
	return connect.NewResponse(response), nil
}

func (c *TestController) PublicAttemptStart(ctx context.Context, req *connect.Request[servicepb.PublicAttemptStartRequest]) (*connect.Response[servicepb.AttemptStartResponse], error) {
	attempt, err := c.service.PublicAttemptStart(ctx, req.Msg.GetRecordBook(), req.Msg.GetSessionId())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptStartResponse{Attempt: toProtoAttempt(attempt)}), nil
}

func (c *TestController) PublicAttemptSubmit(ctx context.Context, req *connect.Request[servicepb.PublicAttemptSubmitRequest]) (*connect.Response[servicepb.AttemptSubmitResponse], error) {
	answers := make([]service.AnswerInput, 0, len(req.Msg.GetAnswers()))
	for _, answer := range req.Msg.GetAnswers() {
		if answer == nil {
			return nil, testError(utils.ErrInvalidAnswer)
		}
		answers = append(answers, service.AnswerInput{QuestionID: answer.GetQuestionId(), OptionID: answer.GetOptionId()})
	}
	attempt, err := c.service.PublicAttemptSubmit(ctx, req.Msg.GetRecordBook(), req.Msg.GetAttemptId(), answers)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptSubmitResponse{Result: &entity.AttemptResult{
		AttemptId: attempt.ID, CorrectCount: attempt.CorrectCount, TotalCount: attempt.TotalCount,
		ScorePercent: attempt.ScorePercent, CompletedAt: timestampOrNil(attempt.CompletedAt),
	}}), nil
}

func (c *TestController) AttemptStart(ctx context.Context, req *connect.Request[servicepb.AttemptStartRequest]) (*connect.Response[servicepb.AttemptStartResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	attempt, err := c.service.AttemptStart(ctx, userID, req.Msg.GetSessionId())
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptStartResponse{Attempt: toProtoAttempt(attempt)}), nil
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
	attempt, err := c.service.AttemptSubmit(ctx, userID, req.Msg.GetAttemptId(), answers)
	if err != nil {
		return nil, testError(err)
	}
	return connect.NewResponse(&servicepb.AttemptSubmitResponse{Result: &entity.AttemptResult{
		AttemptId: attempt.ID, CorrectCount: attempt.CorrectCount, TotalCount: attempt.TotalCount,
		ScorePercent: attempt.ScorePercent, CompletedAt: timestampOrNil(attempt.CompletedAt),
	}}), nil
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
		})
	}
	return connect.NewResponse(&servicepb.SessionStatisticsResponse{Statistics: response}), nil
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

func bankInput(input *entity.TestBank) (models.TestBank, error) {
	if input == nil {
		return models.TestBank{}, utils.ErrInvalidTest
	}
	kind, err := testType(input.GetType())
	if err != nil {
		return models.TestBank{}, err
	}
	examKind, err := examKindName(input.GetExamKind())
	if err != nil {
		return models.TestBank{}, err
	}
	discipline, err := testDisciplineName(input.GetDiscipline())
	if err != nil {
		return models.TestBank{}, err
	}
	bank := models.TestBank{
		ID: input.GetId(), Revision: input.GetRevision(), OwnerUserID: input.GetOwnerUserId(), Title: input.GetTitle(),
		Type: kind, ExamKind: examKind, Specialty: input.GetSpecialty(), Discipline: discipline,
		FacultyCode: int32(input.GetFaculty()), Course: int32(input.GetCourse()), AcademicYear: input.GetAcademicYear(),
		Season: input.GetSeason(), VariantCount: input.GetVariantCount(), DurationMinutes: input.GetDurationMinutes(),
		ExcellentFromPercent: input.GetExcellentFromPercent(), GoodFromPercent: input.GetGoodFromPercent(),
		SatisfactoryFromPercent: input.GetSatisfactoryFromPercent(), Sections: make([]models.BankSection, 0, len(input.GetSections())),
	}
	for _, section := range input.GetSections() {
		if section == nil {
			return models.TestBank{}, utils.ErrInvalidTest
		}
		converted := models.BankSection{Name: section.GetName(), Quota: section.GetQuota(), ReadyVariant: section.GetReadyVariant(), Topics: make([]models.BankTopic, 0, len(section.GetTopics()))}
		for _, topic := range section.GetTopics() {
			if topic == nil {
				return models.TestBank{}, utils.ErrInvalidTest
			}
			convertedTopic := models.BankTopic{Name: topic.GetName(), Questions: make([]models.BankQuestion, 0, len(topic.GetQuestions()))}
			for _, question := range topic.GetQuestions() {
				if question == nil {
					return models.TestBank{}, utils.ErrInvalidTest
				}
				convertedQuestion := models.BankQuestion{Prompt: question.GetPrompt(), Options: make([]models.BankOption, 0, len(question.GetOptions()))}
				for _, option := range question.GetOptions() {
					if option == nil {
						return models.TestBank{}, utils.ErrInvalidTest
					}
					convertedQuestion.Options = append(convertedQuestion.Options, models.BankOption{Text: option.GetText(), IsCorrect: option.GetIsCorrect()})
				}
				convertedTopic.Questions = append(convertedTopic.Questions, convertedQuestion)
			}
			converted.Topics = append(converted.Topics, convertedTopic)
		}
		bank.Sections = append(bank.Sections, converted)
	}
	return bank, nil
}

func toProtoBank(bank *models.TestBank) *entity.TestBank {
	if bank == nil {
		return nil
	}
	out := &entity.TestBank{
		Id: bank.ID, Revision: bank.Revision, OwnerUserId: bank.OwnerUserID, Title: bank.Title,
		Type: testTypeProto(bank.Type), ExamKind: examKindProto(bank.ExamKind), Specialty: bank.Specialty,
		Discipline: testDisciplineProto(bank.Discipline), Faculty: enum.UserStudentFaculty(bank.FacultyCode),
		Course: enum.UserStudentCourse(bank.Course), AcademicYear: bank.AcademicYear, Season: bank.Season,
		VariantCount: bank.VariantCount, DurationMinutes: bank.DurationMinutes,
		ExcellentFromPercent: bank.ExcellentFromPercent, GoodFromPercent: bank.GoodFromPercent,
		SatisfactoryFromPercent: bank.SatisfactoryFromPercent, Sections: make([]*entity.TestBankSection, 0, len(bank.Sections)),
		CreatedAt: timestampOrNil(&bank.CreatedAt), UpdatedAt: timestampOrNil(&bank.UpdatedAt),
	}
	for _, section := range bank.Sections {
		converted := &entity.TestBankSection{Name: section.Name, Quota: section.Quota, ReadyVariant: section.ReadyVariant, Topics: make([]*entity.TestBankTopic, 0, len(section.Topics))}
		for _, topic := range section.Topics {
			convertedTopic := &entity.TestBankTopic{Name: topic.Name, Questions: make([]*entity.TestBankQuestion, 0, len(topic.Questions))}
			for _, question := range topic.Questions {
				convertedQuestion := &entity.TestBankQuestion{Prompt: question.Prompt, Options: make([]*entity.TestBankOption, 0, len(question.Options))}
				for _, option := range question.Options {
					convertedQuestion.Options = append(convertedQuestion.Options, &entity.TestBankOption{Text: option.Text, IsCorrect: option.IsCorrect})
				}
				convertedTopic.Questions = append(convertedTopic.Questions, convertedQuestion)
			}
			converted.Topics = append(converted.Topics, convertedTopic)
		}
		out.Sections = append(out.Sections, converted)
	}
	return out
}

func toProtoBankVariant(variant *models.BankVariant) *entity.TestBankVariant {
	if variant == nil {
		return nil
	}
	return &entity.TestBankVariant{
		Id: variant.ID, BankId: variant.BankID, BankRevision: variant.BankRevision,
		TestId: variant.TestID, Title: variant.Title, DurationMinutes: variant.DurationMinutes,
		CreatedAt: timestampOrNil(&variant.CreatedAt),
	}
}

func testInput(title, subject string, discipline entity.TestDiscipline, faculty enum.UserStudentFaculty, course enum.UserStudentCourse, excellentFrom, goodFrom, satisfactoryFrom int32, kind entity.TestType, examKind entity.ExamKind, questions []*servicepb.TestQuestionInput) (service.TestInput, error) {
	testKind, err := testType(kind)
	if err != nil || testKind == "" {
		return service.TestInput{}, utils.ErrInvalidTest
	}
	examCategory, err := examKindName(examKind)
	if err != nil {
		return service.TestInput{}, err
	}
	disciplineName, err := testDisciplineName(discipline)
	if err != nil {
		return service.TestInput{}, err
	}
	input := service.TestInput{
		Title: title, Subject: subject, Discipline: disciplineName, FacultyCode: int32(faculty),
		Course: int32(course), ExcellentFromPercent: excellentFrom, GoodFromPercent: goodFrom, SatisfactoryFromPercent: satisfactoryFrom,
		Type: testKind, ExamKind: examCategory,
		Questions: make([]service.QuestionInput, 0, len(questions)),
	}
	for _, question := range questions {
		if question == nil {
			return service.TestInput{}, utils.ErrInvalidTest
		}
		item := service.QuestionInput{Prompt: question.GetPrompt(), Options: make([]service.OptionInput, 0, len(question.GetOptions()))}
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

func examKindName(kind entity.ExamKind) (string, error) {
	switch kind {
	case entity.ExamKind_EXAM_KIND_UNSPECIFIED:
		return "", nil
	case entity.ExamKind_EXAM_KIND_GIA:
		return "gia", nil
	case entity.ExamKind_EXAM_KIND_PRE_EXAM:
		return "pre_exam", nil
	default:
		return "", utils.ErrInvalidTest
	}
}

func examKindProto(kind string) entity.ExamKind {
	switch kind {
	case "gia":
		return entity.ExamKind_EXAM_KIND_GIA
	case "pre_exam":
		return entity.ExamKind_EXAM_KIND_PRE_EXAM
	default:
		return entity.ExamKind_EXAM_KIND_UNSPECIFIED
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
	if kind == "current" {
		return entity.TestType_TEST_TYPE_CURRENT
	}
	if kind == "exam" {
		return entity.TestType_TEST_TYPE_EXAM
	}
	return entity.TestType_TEST_TYPE_UNSPECIFIED
}

func toProtoTest(test *models.Test) *entity.Test {
	result := &entity.Test{
		Id: test.ID, OwnerUserId: test.OwnerUserID, Title: test.Title, Subject: test.Subject,
		Type: testTypeProto(test.Type), ExamKind: examKindProto(test.ExamKind), Discipline: testDisciplineProto(test.Discipline), Faculty: enum.UserStudentFaculty(test.FacultyCode), Course: enum.UserStudentCourse(test.Course),
		ExcellentFromPercent: test.ExcellentFromPercent, GoodFromPercent: test.GoodFromPercent, SatisfactoryFromPercent: test.SatisfactoryFromPercent,
		CreatedAt: timestamppb.New(test.CreatedAt), UpdatedAt: timestamppb.New(test.UpdatedAt),
		Questions: make([]*entity.TestQuestion, 0, len(test.Questions)),
	}
	for i := range test.Questions {
		question := &test.Questions[i]
		item := &entity.TestQuestion{Id: question.ID, Position: question.Position, Prompt: question.Prompt, Options: make([]*entity.TestOption, 0, len(question.Options))}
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
		Type: testTypeProto(test.Type), ExamKind: examKindProto(test.ExamKind), Discipline: testDisciplineProto(test.Discipline), Faculty: enum.UserStudentFaculty(test.FacultyCode), Course: enum.UserStudentCourse(test.Course), QuestionCount: int32(len(test.Questions)),
		ExcellentFromPercent: test.ExcellentFromPercent, GoodFromPercent: test.GoodFromPercent, SatisfactoryFromPercent: test.SatisfactoryFromPercent,
		CreatedAt: timestamppb.New(test.CreatedAt), UpdatedAt: timestamppb.New(test.UpdatedAt),
	}
}

func toProtoSession(session *models.Session) *entity.TestSession {
	questionCount := session.QuestionCount
	if questionCount == 0 {
		questionCount = int32(len(session.Test.Questions))
	}
	result := &entity.TestSession{
		Id: session.ID, TestId: session.TestID, TestTitle: session.Test.Title, Subject: session.Test.Subject,
		Type: testTypeProto(session.Test.Type), ExamKind: examKindProto(session.Test.ExamKind), Discipline: testDisciplineProto(session.Test.Discipline), Faculty: enum.UserStudentFaculty(session.Test.FacultyCode), Course: enum.UserStudentCourse(session.Test.Course), TargetScope: sessionScopeProto(session.TargetScope), QuestionCount: questionCount,
		ExcellentFromPercent: session.Test.ExcellentFromPercent, GoodFromPercent: session.Test.GoodFromPercent, SatisfactoryFromPercent: session.Test.SatisfactoryFromPercent,
		DurationMinutes: session.DurationMinutes, Mode: sessionModeProto(session.Mode),
		Status: sessionStatus(session.Status), CreatedAt: timestamppb.New(session.CreatedAt),
		OpensAt: timestampOrNil(session.OpensAt), ClosesAt: timestampOrNil(session.ClosesAt),
		Targets: make([]*entity.SessionTarget, 0, len(session.Targets)),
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
	if studentSession.Attempt != nil {
		result.AttemptStatus = attemptStatus(studentSession.Attempt.Status)
		result.AttemptId = studentSession.Attempt.ID
		result.StartedAt = timestamppb.New(studentSession.Attempt.StartedAt)
		result.CompletedAt = timestampOrNil(studentSession.Attempt.CompletedAt)
	}
	return result
}

func toProtoAttempt(attempt *models.Attempt) *entity.Attempt {
	questions := attempt.Session.Test.Questions
	result := &entity.Attempt{
		Id: attempt.ID, SessionId: attempt.SessionID, Status: attemptStatus(attempt.Status),
		StartedAt: timestamppb.New(attempt.StartedAt), DurationSeconds: attempt.DurationMinutes * 60,
		Questions: make([]*entity.AttemptQuestion, 0, len(questions)),
	}
	for i := range questions {
		question := &questions[i]
		item := &entity.AttemptQuestion{Id: question.ID, Position: question.Position, Prompt: question.Prompt, Options: make([]*entity.AttemptOption, 0, len(question.Options))}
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
	case errors.Is(err, utils.ErrBankNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, utils.ErrInvalidTest), errors.Is(err, utils.ErrInvalidAnswer), errors.Is(err, utils.ErrInvalidRecordBook):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, utils.ErrTestHasSessions), errors.Is(err, utils.ErrSessionClosed), errors.Is(err, utils.ErrSessionNotOpen), errors.Is(err, utils.ErrAttemptAlreadyExists), errors.Is(err, utils.ErrAttemptCompleted), errors.Is(err, utils.ErrAttemptExpired), errors.Is(err, utils.ErrAttemptNotCompleted):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, utils.ErrBankConflict):
		return connect.NewError(connect.CodeAborted, err)
	default:
		return connect.NewError(connect.CodeInternal, err)
	}
}
