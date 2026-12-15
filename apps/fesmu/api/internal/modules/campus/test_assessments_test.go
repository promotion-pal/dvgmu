package campus

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io/fs"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/modules/campus/identity"
	"dvgmu/api/internal/modules/campus/test/domain/models"
	tg "dvgmu/api/internal/modules/campus/test/grpc"
	ts "dvgmu/api/internal/modules/campus/test/service"
	tr "dvgmu/api/internal/modules/campus/test/storage"
	tu "dvgmu/api/internal/modules/campus/test/utils"
	p "fesmu/contract/fesmu/campus/portal"
	q "fesmu/contract/fesmu/campus/test/service"
	md "fesmu/contract/mdm/entity"
	mdm "fesmu/contract/mdm/service"
)

type assessmentMDM struct{ directoryStub }

func (assessmentMDM) StudentFetch(context.Context, *connect.Request[mdm.StudentFetchRequest]) (*connect.Response[mdm.StudentFetchResponse], error) {
	var rows []*mdm.StudentWithUser
	for i, v := range []struct {
		id          int64
		book, group string
	}{
		{1, "2024001", "20301"}, {2, "2024002", "20301"}, {3, "2024003", "20303"},
		{1, "2024011", "20302"}, {1, "1025011", "10201"},
	} {
		rows = append(rows, &mdm.StudentWithUser{
			Student: &md.Student{Id: int64(i + 1), UserId: v.id, Status: 1, RecordBook: v.book, Group: v.group},
			User:    &md.User{Id: v.id, Uuid: fmt.Sprint(v.id), LastName: fmt.Sprintf("Учащийся %d", v.id)},
		})
	}
	return connect.NewResponse(&mdm.StudentFetchResponse{Students: rows}), nil
}

func assessmentUser(t *testing.T, id int64, rights ...string) context.Context {
	uuid := fmt.Sprint(id)
	ctx := auth.WithUser(t.Context(), &auth.User{UUID: uuid, Permissions: rights})
	return identity.With(ctx, &mdm.UserFetchByUUIDResponse{User: &md.User{Id: id, Uuid: uuid}})
}

func assessmentBank(prompt string) ts.TestInput {
	return ts.TestInput{
		Title: "Контроль", Type: "exam", ExamKind: "pre_exam", Subject: "Анатомия", FacultyCode: 20, Course: 3,
		Questions: []ts.QuestionInput{{Prompt: prompt, Section: "Раздел", Options: []ts.OptionInput{{Text: "Да", IsCorrect: true}, {Text: "Нет"}}}},
	}
}

func TestCampusSessionAudience(t *testing.T) {
	m := &Module{db: campusTestDB(t), mdm: assessmentMDM{}}
	s := ts.NewTestService(tr.NewTestStorage(m.db), m, m)
	rpc := tg.NewTestController(s)
	staff := assessmentUser(t, 9, "test.manage", "test.results_approve")
	bank, err := s.Create(staff, 9, assessmentBank("Первый вопрос"))
	if err != nil {
		t.Fatal(err)
	}
	show := false
	input := ts.SessionInput{TestID: bank.ID, Scope: "student", StudentRecordBooks: []string{"2024001", "2024002"}, Mode: "supervised", OpensAt: time.Now().Add(-time.Hour), ClosesAt: time.Now().Add(time.Hour), DurationMinutes: 15, QuestionCount: 1, ShowResult: &show}
	session, err := s.IssueSession(staff, 9, input)
	if err != nil {
		t.Fatal(err)
	}
	listed, err := rpc.TestSessionsList(staff, connect.NewRequest(&q.TestSessionsListRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(listed.Msg.Sessions) != 1 || listed.Msg.Sessions[0].ShowResult || len(listed.Msg.Sessions[0].Students) != 2 {
		t.Fatalf("staff session: %v", listed.Msg)
	}
	if err := s.ApproveSessionResults(staff, 9, session.ID); !errors.Is(err, tu.ErrInvalidTest) {
		t.Fatalf("approved hidden results: %v", err)
	}
	for id := int64(1); id <= 3; id++ {
		ctx := assessmentUser(t, id)
		book := fmt.Sprintf("202400%d", id)
		assigned, err := rpc.StudentSessionsList(ctx, connect.NewRequest(&q.StudentSessionsListRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		selected, err := rpc.PublicStudentSessionsList(ctx, connect.NewRequest(&q.PublicStudentSessionsListRequest{RecordBook: book}))
		if err != nil {
			t.Fatal(err)
		}
		if id == 3 {
			if len(assigned.Msg.Sessions) != 0 || len(selected.Msg.Sessions) != 0 {
				t.Fatal("unassigned student has a session")
			}
			if _, err := s.AttemptStart(ctx, id, session.ID, true); !errors.Is(err, tu.ErrSessionNotAssigned) {
				t.Fatalf("unassigned attempt: %v", err)
			}
			continue
		}
		if len(assigned.Msg.Sessions) != 1 || len(selected.Msg.Sessions) != 1 || selected.Msg.Student.GetRecordBook() != book {
			t.Fatalf("assigned sessions for %d: %v %v", id, assigned.Msg, selected.Msg)
		}
		for _, item := range append(assigned.Msg.Sessions, selected.Msg.Sessions...) {
			if item.Session.Id != session.ID || item.Session.Student != nil || len(item.Session.Students) != 0 {
				t.Fatalf("unexpected student session: %v", item)
			}
		}
		if _, err := rpc.TestFetch(ctx, connect.NewRequest(&q.TestFetchRequest{SessionId: session.ID})); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("student fetched answers: %v", err)
		}
	}
	ctx := assessmentUser(t, 1)
	if _, err := s.PublicAttemptStart(ctx, "2024011", session.ID, true); !errors.Is(err, tu.ErrSessionNotAssigned) {
		t.Fatalf("unassigned record book: %v", err)
	}
	attempt, err := s.AttemptStart(ctx, 1, session.ID, true)
	if err != nil || attempt.GroupCode != "20301" {
		t.Fatalf("wrong enrollment: %v %v", attempt, err)
	}
	question := attempt.Session.Test.Questions[0]
	ids := []int64{question.Options[0].ID}
	if err := s.PublicAttemptAnswerSave(ctx, "2024011", attempt.ID, question.ID, ids); !errors.Is(err, tu.ErrSessionNotAssigned) {
		t.Fatalf("answer from other enrollment: %v", err)
	}
	if err := s.PublicAttemptAnswerSave(ctx, "2024001", attempt.ID, question.ID, ids); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PublicAttemptSubmit(ctx, "2024011", attempt.ID, nil, false); !errors.Is(err, tu.ErrSessionNotAssigned) {
		t.Fatalf("submit from other enrollment: %v", err)
	}
	if _, err := s.PublicAttemptSubmit(ctx, "2024001", attempt.ID, nil, false); err != nil {
		t.Fatal(err)
	}
	input.Scope = "groups"
	input.StudentRecordBooks = nil
	input.Targets = []ts.SessionTargetInput{{GroupCode: "20301"}, {GroupCode: "20302"}}
	if _, err := s.IssueSession(staff, 9, input); err != nil {
		t.Fatal(err)
	}
	sessions, err := s.StudentSessionsList(ctx, 1)
	if err != nil || len(sessions) != 2 {
		t.Fatalf("duplicate or missing assignments: %d %v", len(sessions), err)
	}
	byBook, _, err := s.PublicStudentSessionsList(ctx, "2024011")
	if err != nil || len(byBook) != 1 || byBook[0].Session.TargetScope != "groups" {
		t.Fatalf("assignments by record book: %d %v", len(byBook), err)
	}
	byBook, _, err = s.PublicStudentSessionsList(ctx, "1025011")
	if err != nil || len(byBook) != 0 {
		t.Fatalf("wrong course: %d %v", len(byBook), err)
	}
}

func TestCampusBankRevisions(t *testing.T) {
	m := &Module{db: campusTestDB(t), mdm: assessmentMDM{}}
	s := ts.NewTestService(tr.NewTestStorage(m.db), m, m)
	rpc := tg.NewTestController(s)
	staff := assessmentUser(t, 9, "test.manage")
	peer := assessmentUser(t, 8, "test.manage")
	save := func(ctx context.Context, id int64, marker byte) int64 {
		content := append([]byte("\x89PNG\r\n\x1a\n"), marker)
		file, err := m.SaveTestImage(ctx, id, "test.png", content)
		if err != nil {
			t.Fatal(err)
		}
		return file.Id
	}
	linked := save(staff, 9, 1)
	foreign := save(staff, 9, 2)
	own := save(peer, 8, 3)
	input := assessmentBank("Вопрос из снимка")
	input.Questions[0].ImageFileIDs = []int64{linked}
	bank, err := s.Create(staff, 9, input)
	if err != nil {
		t.Fatal(err)
	}
	quota := []ts.SessionSectionQuotaInput{{Section: "Раздел", QuestionCount: 1}}
	issue := ts.SessionInput{TestID: bank.ID, Scope: "course", Mode: "supervised", OpensAt: time.Now().Add(-time.Hour), ClosesAt: time.Now().Add(time.Hour), DurationMinutes: 15, QuestionCount: 1, SectionQuotas: quota}
	session, err := s.IssueSession(staff, 9, issue)
	if err != nil {
		t.Fatal(err)
	}
	changed := assessmentBank("Новый вопрос")
	changed.Type, changed.ExamKind, changed.Course = "current", "", 2
	changed.ExcellentFromPercent, changed.GoodFromPercent, changed.SatisfactoryFromPercent = 95, 85, 75
	changed.Questions[0].Options = []ts.OptionInput{{Text: "Да"}, {Text: "Нет", IsCorrect: true}}
	changed.Questions[0].Section = "Новый раздел"
	changed.Questions[0].ImageFileIDs = []int64{linked, foreign}
	if _, err := s.Update(peer, 8, bank.ID, changed); !errors.Is(err, tu.ErrInvalidTest) {
		t.Fatalf("attached unrelated image: %v", err)
	}
	changed.Questions[0].ImageFileIDs = []int64{own, linked}
	if _, err := s.Update(peer, 8, bank.ID, changed); err != nil {
		t.Fatal(err)
	}
	latest, err := rpc.TestFetch(peer, connect.NewRequest(&q.TestFetchRequest{TestId: bank.ID}))
	if err != nil {
		t.Fatal(err)
	}
	previews := latest.Msg.Test.Questions[0].PreviewImages
	if len(previews) != 2 || !bytes.HasSuffix(previews[0].Content, []byte{3}) || !bytes.HasSuffix(previews[1].Content, []byte{1}) {
		t.Fatal("previews out of order")
	}
	old, err := rpc.TestFetch(peer, connect.NewRequest(&q.TestFetchRequest{SessionId: session.ID}))
	if err != nil || len(old.Msg.Test.Questions) != 1 || old.Msg.Test.Questions[0].Prompt != "Вопрос из снимка" {
		t.Fatalf("snapshot: %v %v", old, err)
	}
	if _, err := s.StudentLookupByRecordBook(peer, 8, bank.ID, session.ID, "2024001"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateSession(peer, 8, session.ID, issue, "open"); err != nil {
		t.Fatal(err)
	}
	for kind, want := range map[string]int{"exam": 1, "current": 0} {
		list, err := s.SessionsList(peer, 8, kind)
		if err != nil || len(list) != want {
			t.Fatalf("%s sessions: %d %v", kind, len(list), err)
		}
	}
	student := assessmentUser(t, 2)
	attempt, err := s.AttemptStart(student, 2, session.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	question := bank.Questions[0]
	if err := s.AttemptAnswerSave(student, 2, attempt.ID, question.ID, []int64{question.Options[0].ID}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		completed, err := s.AttemptSubmit(student, 2, attempt.ID, nil, false)
		if err != nil || completed.Session.Test.Type != "exam" || completed.ScorePercent != 100 {
			t.Fatalf("graded against the wrong revision: %v %v", completed, err)
		}
	}
	stats, _, _, mean, err := s.SessionStatistics(peer, 8, session.ID)
	if err != nil || mean != 100 || stats.Session.Test.ExcellentFromPercent != 90 || stats.Session.Test.Type != "exam" {
		t.Fatalf("statistics: %v %v", stats, err)
	}
	if _, err := s.GenerateExamStatementDocument(peer, 8, session.ID); err != nil {
		t.Fatal(err)
	}
	changed.Type, changed.ExamKind = "exam", "gia"
	if _, err := s.Update(peer, 8, bank.ID, changed); err != nil {
		t.Fatal(err)
	}
	changed.Questions[0].Prompt = "Окончательная версия"
	if _, err := s.Update(peer, 8, bank.ID, changed); err != nil {
		t.Fatal(err)
	}
	banks, err := s.List(peer, 8, "exam")
	if err != nil || len(banks) != 1 || banks[0].QuestionCount != 1 {
		t.Fatalf("archived questions counted: %v %v", banks, err)
	}
	if _, err := tr.NewTestStorage(m.db).CreateGiaVariants(peer, bank.ID, 1, []models.SessionSectionQuota{{Section: "Раздел", QuestionCount: 1}}); !errors.Is(err, tu.ErrInvalidTest) {
		t.Fatalf("generated from archived section: %v", err)
	}
	variants, err := s.GenerateGiaVariants(peer, 8, bank.ID, 3, []ts.SessionSectionQuotaInput{{Section: "Новый раздел", QuestionCount: 1}})
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range variants {
		if len(v.Questions) != 1 || v.Questions[0].Prompt != "Окончательная версия" {
			t.Fatalf("archived question in variant: %v", v.Questions)
		}
	}
}

func assessmentRows(t *testing.T, m *Module, ctx context.Context, id int64) [][]string {
	t.Helper()
	res, err := m.Download(ctx, connect.NewRequest(&p.DownloadRequest{Id: id}))
	if err != nil {
		t.Fatal(err)
	}
	doc, err := zip.NewReader(bytes.NewReader(res.Msg.Content), int64(len(res.Msg.Content)))
	if err != nil {
		t.Fatal(err)
	}
	body, err := fs.ReadFile(doc, "word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	var content struct {
		Rows []struct {
			Text []string `xml:"tc>p>r>t"`
		} `xml:"body>tbl>tr"`
	}
	if err := xml.Unmarshal(body, &content); err != nil {
		t.Fatal(err)
	}
	var rows [][]string
	for _, row := range content.Rows {
		rows = append(rows, row.Text)
	}
	return rows
}

func TestCampusStatementAfterReassignment(t *testing.T) {
	m := &Module{db: campusTestDB(t), mdm: assessmentMDM{}}
	s := ts.NewTestService(tr.NewTestStorage(m.db), m, m)
	staff := assessmentUser(t, 9, "test.manage")
	input := assessmentBank("Вопрос")
	input.Questions = slices.Repeat(input.Questions, 25)
	bank, err := s.Create(staff, 9, input)
	if err != nil {
		t.Fatal(err)
	}
	issue := ts.SessionInput{
		TestID: bank.ID, Scope: "student", StudentRecordBooks: []string{"2024001", "2024002"},
		Mode: "supervised", OpensAt: time.Now().Add(-time.Hour), ClosesAt: time.Now().Add(time.Hour), DurationMinutes: 15, QuestionCount: 25,
	}
	session, err := s.IssueSession(staff, 9, issue)
	if err != nil {
		t.Fatal(err)
	}
	student := assessmentUser(t, 1)
	attempt, err := s.AttemptStart(student, 1, session.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	for i, question := range bank.Questions {
		option := question.Options[0]
		if i >= 23 {
			option = question.Options[1]
		}
		if err := s.AttemptAnswerSave(student, 1, attempt.ID, question.ID, []int64{option.ID}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.AttemptSubmit(student, 1, attempt.ID, nil, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AttemptStart(assessmentUser(t, 2), 2, session.ID, true); err != nil {
		t.Fatal(err)
	}
	input.ExcellentFromPercent, input.GoodFromPercent, input.SatisfactoryFromPercent = 95, 80, 70
	if _, err := s.Update(staff, 9, bank.ID, input); err != nil {
		t.Fatal(err)
	}
	check := func(id int64) {
		t.Helper()
		rows := assessmentRows(t, m, staff, id)
		for _, expected := range [][]string{
			{"20301", "УЧАЩИЙСЯ 1", "92%", "Отл.", "1"},
			{"20301", "УЧАЩИЙСЯ 2", "—", "Не завершил", ""},
			{"20303", "УЧАЩИЙСЯ 3", "—", "Не явился", ""},
			{"20301", "92,00%", "5,0", "1(100%)", "0(0%)", "0(0%)", "0(0%)"},
		} {
			if !slices.ContainsFunc(rows, func(row []string) bool { return slices.Equal(row, expected) }) {
				t.Fatalf("expected %v in DOCX, got %v", expected, rows)
			}
		}
		if len(rows) != 8 {
			t.Fatalf("unexpected rows: %v", rows)
		}
	}
	issue.StudentRecordBooks = []string{"2024003"}
	if _, err := s.UpdateSession(staff, 9, session.ID, issue, "open"); err != nil {
		t.Fatal(err)
	}
	doc, err := s.GenerateSessionResultsDocument(staff, 9, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	check(doc.Id)
	if _, err := m.Download(student, connect.NewRequest(&p.DownloadRequest{Id: doc.Id})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student read staff report: %v", err)
	}
	if assigned, err := s.StudentSessionsList(student, 1); err != nil || len(assigned) != 0 {
		t.Fatalf("prior recipient still assigned: %v %v", assigned, err)
	}
	issue.Scope = "course"
	issue.StudentRecordBooks = nil
	if _, err := s.UpdateSession(staff, 9, session.ID, issue, "open"); err != nil {
		t.Fatal(err)
	}
	statement, err := s.GenerateExamStatementDocument(staff, 9, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	check(statement.Id)
}
