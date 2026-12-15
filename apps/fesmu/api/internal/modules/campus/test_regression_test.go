package campus

import (
	"errors"
	"testing"
	"time"

	"dvgmu/api/internal/modules/campus/test/domain/models"
	ts "dvgmu/api/internal/modules/campus/test/service"
	tr "dvgmu/api/internal/modules/campus/test/storage"
	tu "dvgmu/api/internal/modules/campus/test/utils"
)

func regressionExam(t *testing.T) (*Module, *ts.TestService, *models.Session, ts.SessionInput, *models.Attempt) {
	t.Helper()
	m := &Module{db: campusTestDB(t), mdm: assessmentMDM{}}
	s := ts.NewTestService(tr.NewTestStorage(m.db), m, m)
	staff := assessmentUser(t, 9, "test.manage")
	input := assessmentBank("Первый")
	input.Questions = append(input.Questions, assessmentBank("Второй").Questions[0])
	bank, err := s.Create(staff, 9, input)
	if err != nil {
		t.Fatal(err)
	}
	issue := ts.SessionInput{TestID: bank.ID, Scope: "student", StudentRecordBooks: []string{"2024001"}, Mode: "supervised", OpensAt: time.Now().Add(-time.Hour), ClosesAt: time.Now().Add(time.Hour), DurationMinutes: 15, QuestionCount: 2}
	session, err := s.IssueSession(staff, 9, issue)
	if err != nil {
		t.Fatal(err)
	}
	attempt, err := s.AttemptStart(assessmentUser(t, 1), 1, session.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	return m, s, session, issue, attempt
}

func TestCampusFinalAnswers(t *testing.T) {
	m, s, _, _, attempt := regressionExam(t)
	student := assessmentUser(t, 1)
	q1, q2 := attempt.Session.Test.Questions[0], attempt.Session.Test.Questions[1]
	if err := s.AttemptAnswerSave(student, 1, attempt.ID, q1.ID, []int64{q1.Options[1].ID}); err != nil {
		t.Fatal(err)
	}
	first := ts.AnswerInput{QuestionID: q1.ID, OptionID: q1.Options[0].ID}
	second := ts.AnswerInput{QuestionID: q2.ID, OptionID: q2.Options[0].ID}
	for _, tc := range []struct {
		answers []ts.AnswerInput
		want    error
	}{
		{[]ts.AnswerInput{first}, tu.ErrUnansweredQuestions},
		{[]ts.AnswerInput{first, first, second}, tu.ErrInvalidAnswer},
		{[]ts.AnswerInput{first, {QuestionID: q1.ID, OptionID: q1.Options[1].ID}, second}, tu.ErrInvalidAnswer},
		{[]ts.AnswerInput{first, {QuestionID: q2.ID, OptionID: q1.Options[1].ID}}, tu.ErrInvalidAnswer},
	} {
		if _, err := s.AttemptSubmit(student, 1, attempt.ID, tc.answers, false); !errors.Is(err, tc.want) {
			t.Fatalf("invalid submission: %v, want %v", err, tc.want)
		}
	}
	var saved []models.Answer
	if err := m.db.Where("attempt_id = ?", attempt.ID).Find(&saved).Error; err != nil || len(saved) != 1 || saved[0].OptionID != q1.Options[1].ID {
		t.Fatalf("lost previous answer: %v %v", saved, err)
	}
	result, err := s.PublicAttemptSubmit(student, "2024001", attempt.ID, []ts.AnswerInput{first, second}, false)
	if err != nil || result.ScorePercent != 100 {
		t.Fatalf("final answers: %v %v", result, err)
	}
	first.OptionID = q1.Options[1].ID
	result, err = s.AttemptSubmit(student, 1, attempt.ID, []ts.AnswerInput{first, second}, false)
	if err != nil || result.ScorePercent != 100 || len(result.Answers) != 2 {
		t.Fatalf("retry changed result: %v %v", result, err)
	}
}

func TestCampusReassignedAttempt(t *testing.T) {
	_, s, session, issue, attempt := regressionExam(t)
	student := assessmentUser(t, 1)
	staff := assessmentUser(t, 9, "test.manage")
	issue.StudentRecordBooks = []string{"2024002"}
	if _, err := s.UpdateSession(staff, 9, session.ID, issue, "open"); err != nil {
		t.Fatal(err)
	}
	q := attempt.Session.Test.Questions[0]
	if err := s.AttemptAnswerSave(student, 1, attempt.ID, q.ID, []int64{q.Options[0].ID}); !errors.Is(err, tu.ErrSessionNotAssigned) {
		t.Fatalf("save after reassignment: %v", err)
	}
	if _, err := s.AttemptSubmit(student, 1, attempt.ID, nil, false); !errors.Is(err, tu.ErrSessionNotAssigned) {
		t.Fatalf("submit after reassignment: %v", err)
	}
}

func TestCampusLateFinalAnswers(t *testing.T) {
	m, s, _, _, attempt := regressionExam(t)
	student := assessmentUser(t, 1)
	var final []ts.AnswerInput
	for _, q := range attempt.Session.Test.Questions {
		final = append(final, ts.AnswerInput{QuestionID: q.ID, OptionID: q.Options[0].ID})
	}
	if err := s.AttemptAnswerSave(student, 1, attempt.ID, final[0].QuestionID, []int64{final[0].OptionID}); err != nil {
		t.Fatal(err)
	}
	if err := m.db.Model(&models.Attempt{}).Where("id = ?", attempt.ID).Update("started_at", time.Now().Add(-time.Hour)).Error; err != nil {
		t.Fatal(err)
	}
	result, err := s.AttemptSubmit(student, 1, attempt.ID, final, false)
	if err != nil || result.ScorePercent != 50 {
		t.Fatalf("late submission: %v %v", result, err)
	}
}

func TestCampusResultApprovalAfterHiding(t *testing.T) {
	m, s, session, issue, _ := regressionExam(t)
	manager := assessmentUser(t, 9, "test.exam_manage")
	reviewer := assessmentUser(t, 8, "test.results_approve")
	if err := s.ApproveSessionResults(manager, 9, session.ID); !errors.Is(err, tu.ErrPermissionDenied) {
		t.Fatalf("manager approved their own results: %v", err)
	}
	if err := s.ApproveSessionResults(reviewer, 8, session.ID); err != nil {
		t.Fatal(err)
	}
	update := func(show bool) *models.Session {
		t.Helper()
		issue.ShowResult = &show
		updated, err := s.UpdateSession(manager, 9, session.ID, issue, "open")
		if err != nil {
			t.Fatal(err)
		}
		return updated
	}
	if !update(true).ResultsApproved {
		t.Fatal("ordinary update revoked approval")
	}
	if update(false).ResultsApproved {
		t.Error("hidden results retained approval")
	}
	if err := tr.NewTestStorage(m.db).ApproveSessionResults(manager, session.ID); !errors.Is(err, tu.ErrInvalidTest) {
		t.Errorf("storage approved hidden results: %v", err)
	}
	if update(true).ResultsApproved {
		t.Fatal("manager republished without reviewer approval")
	}
	if err := s.ApproveSessionResults(reviewer, 8, session.ID); err != nil {
		t.Fatal(err)
	}
}

func TestCampusArchivedSessionCannotReopenByEditing(t *testing.T) {
	_, s, session, issue, _ := regressionExam(t)
	manager := assessmentUser(t, 9, "test.exam_manage")
	if err := s.ArchiveSession(manager, 9, session.ID, true); err != nil {
		t.Fatal(err)
	}
	issue.StudentRecordBooks = []string{"2024002"}
	if _, err := s.UpdateSession(manager, 9, session.ID, issue, "open"); !errors.Is(err, tu.ErrSessionClosed) {
		t.Errorf("reopened archived session: %v", err)
	}
	if _, err := s.AttemptStart(assessmentUser(t, 2), 2, session.ID, true); err == nil {
		t.Error("started archived session")
	}
	if err := s.ArchiveSession(manager, 9, session.ID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateSession(manager, 9, session.ID, issue, "open"); err != nil {
		t.Fatal(err)
	}
}
