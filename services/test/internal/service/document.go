package service

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/utils"
	fileentity "fesmu/contract/file/entity"
	fileenum "fesmu/contract/file/enum"
)

var documentLocation = time.FixedZone("VLAT", 10*60*60)

type documentLearner struct {
	userID     int64
	fullName   string
	recordBook string
	groupCode  string
	attempt    *models.Attempt
}

func (s *TestService) GenerateTestQuestionDocument(ctx context.Context, userID, testID int64) (*fileentity.File, error) {
	if s.documents == nil {
		return nil, fmt.Errorf("document generation is not configured")
	}
	test, err := s.Fetch(ctx, userID, testID)
	if err != nil {
		return nil, err
	}
	rows := make([][]string, 0, len(test.Questions))
	for i, question := range test.Questions {
		questionNumber := strconv.Itoa(i + 1)
		if test.Type == "gia" {
			questionNumber = fmt.Sprintf("%03d", i+1)
		}
		options := make([]string, 0, len(question.Options))
		for j, option := range question.Options {
			mark := ""
			if option.IsCorrect {
				mark = " (верный ответ)"
			}
			options = append(options, fmt.Sprintf("%d. %s%s", j+1, option.Text, mark))
		}
		rows = append(rows, []string{questionNumber, utils.StripQuestionNumbering(question.Prompt), strings.Join(options, " · ")})
	}
	fields := map[string]string{
		"test_title": test.Title, "discipline": disciplineLabel(test.Discipline, test.Subject),
		"faculty": facultyLabel(test.FacultyCode), "course": courseLabel(test.Course),
		"question_count": strconv.Itoa(len(test.Questions)),
		"generated_at":   time.Now().In(documentLocation).Format("02.01.2006 15:04"),
	}
	return s.documents.GenerateTemplateDocument(ctx, userID, fileenum.DocumentType_DOCUMENT_TYPE_TEST_QUESTION_SHEET, fields, map[string][][]string{"rows": rows})
}

func (s *TestService) GenerateSessionResultsDocument(ctx context.Context, userID, sessionID int64, group string) (*fileentity.File, error) {
	return s.generateSessionDocument(ctx, userID, sessionID, group, false)
}
func (s *TestService) GenerateExamStatementDocument(ctx context.Context, userID, sessionID int64, group string) (*fileentity.File, error) {
	return s.generateSessionDocument(ctx, userID, sessionID, group, true)
}
func (s *TestService) generateSessionDocument(ctx context.Context, userID, sessionID int64, group string, examStatement bool) (*fileentity.File, error) {
	if s.documents == nil {
		return nil, fmt.Errorf("document generation is not configured")
	}
	stats, started, completed, average, err := s.SessionStatistics(ctx, userID, sessionID)
	if err != nil {
		return nil, err
	}
	session, test := stats.Session, stats.Session.Test
	if examStatement && !isExamType(test.Type) {
		return nil, utils.ErrInvalidTest
	}
	learners, err := s.sessionDocumentLearners(ctx, userID, session, test.Type, stats.Attempts)
	if err != nil {
		return nil, err
	}
	group = strings.TrimSpace(group)
	if group != "" {
		filtered := make([]documentLearner, 0)
		for _, learner := range learners {
			if strings.EqualFold(strings.TrimSpace(learner.groupCode), group) {
				filtered = append(filtered, learner)
			}
		}
		learners = filtered
		started, completed, average = 0, 0, 0
		for _, learner := range learners {
			if learner.attempt == nil {
				continue
			}
			started++
			if learner.attempt.Status == "completed" {
				completed++
				average += attemptScorePercent(*learner.attempt)
			}
		}
		if completed > 0 {
			average /= float64(completed)
		}
	}
	completedLearners := make([]documentLearner, 0, len(learners))
	for _, learner := range learners {
		if learner.attempt != nil && learner.attempt.Status == "completed" {
			completedLearners = append(completedLearners, learner)
		}
	}
	learners = completedLearners
	sort.SliceStable(learners, func(i, j int) bool {
		a, b := learners[i], learners[j]
		ad := a.attempt != nil && a.attempt.Status == "completed"
		bd := b.attempt != nil && b.attempt.Status == "completed"
		if ad != bd {
			return ad
		}
		if ad && a.attempt.ScorePercent != b.attempt.ScorePercent {
			return a.attempt.ScorePercent > b.attempt.ScorePercent
		}
		if a.groupCode != b.groupCode {
			return a.groupCode < b.groupCode
		}
		return a.fullName < b.fullName
	})
	if test.Type == "gia" {
		kind := fileenum.DocumentType_DOCUMENT_TYPE_TEST_SESSION_RESULTS
		if examStatement {
			kind = fileenum.DocumentType_DOCUMENT_TYPE_EXAM_SESSION_STATEMENT
		}
		return s.generateGiaStatement(ctx, userID, session, learners, kind)
	}
	rows := make([][]string, 0, len(learners))
	rank := 0
	for _, learner := range learners {
		attempt := learner.attempt
		correct, grade, rating := "—", "Не явился", ""
		if attempt != nil {
			if attempt.Status == "completed" {
				correct = fmt.Sprintf("%.0f%%", attemptScorePercent(*attempt))
				grade = abbreviatedGradeTitle(attempt.ScorePercent, test)
				rank++
				rating = strconv.Itoa(rank)
			} else if attempt.Status == "in_progress" {
				correct, grade = "—", "Не завершил"
			} else {
				correct, grade = "—", "Время истекло"
			}
		}
		rows = append(rows, []string{learner.groupCode, strings.ToUpper(learner.fullName), correct, grade, rating})
	}
	sessionDate := session.CreatedAt
	if session.OpensAt != nil {
		sessionDate = *session.OpensAt
	}
	window := "не задано"
	if session.OpensAt != nil && session.ClosesAt != nil {
		window = session.OpensAt.In(documentLocation).Format("02.01.2006 15:04") + " — " + session.ClosesAt.In(documentLocation).Format("02.01.2006 15:04")
	}
	kind := fileenum.DocumentType_DOCUMENT_TYPE_TEST_SESSION_RESULTS
	if examStatement {
		kind = fileenum.DocumentType_DOCUMENT_TYPE_EXAM_SESSION_STATEMENT
	}
	audience := sessionAudience(session)
	if session.TargetScope == "student" {
		names := make([]string, 0, len(learners))
		for _, learner := range learners {
			names = append(names, strings.TrimSpace(learner.fullName+" · "+learner.groupCode))
		}
		audience = strings.Join(names, ", ")
	}
	fields := map[string]string{
		"test_title": test.Title, "discipline": disciplineLabel(test.Discipline, test.Subject),
		"faculty": facultyLabel(test.FacultyCode), "course": courseLabel(test.Course),
		"audience": audience, "duration": strconv.Itoa(int(session.DurationMinutes)),
		"session_window": window, "session_date": sessionDate.In(documentLocation).Format("02.01.2006"),
		"started_count": strconv.Itoa(int(started)), "completed_count": strconv.Itoa(int(completed)),
		"average_score": fmt.Sprintf("%.0f%%", average), "generated_at": time.Now().In(documentLocation).Format("02.01.2006, 15:04"),
	}
	tables := map[string][][]string{"students": rows, "summary": examStatementSummaryRows(learners, test, "По курсу", false)}
	if test.Type == "current" {
		fields["current_assessment"] = "true"
	}
	if test.Type == "pre_exam" {
		fields["pre_exam_statement"] = "true"
		fields["statement_heading"] = preExamStatementHeading(session)
		fields["variant_title"] = preExamVariantTitle(session)
		tables["summary"] = examStatementSummaryRows(learners, test, "По варианту", true)
	}
	if examStatement {
		if test.Type != "pre_exam" {
			fields["statement_heading"] = examStatementHeading(session)
		}
		fields["header_date"] = time.Now().In(documentLocation).Format("02/01/06, 15:04")
		tables["summary"] = examStatementSummaryRows(learners, test, "По варианту", test.Type == "pre_exam")
	}
	return s.documents.GenerateTemplateDocument(ctx, userID, kind, fields, tables)
}

// A GIA statement keeps the reference form's columns and adds the dated
// results of the same student in the same specialty and discipline.
func (s *TestService) generateGiaStatement(ctx context.Context, userID int64, session models.Session, learners []documentLearner, kind fileenum.DocumentType) (*fileentity.File, error) {
	attempts := make([]models.Attempt, 0, len(learners))
	for _, learner := range learners {
		if learner.attempt != nil && learner.attempt.Status == "completed" {
			attempts = append(attempts, *learner.attempt)
		}
	}
	history, specialty, date, err := s.GiaStatementInfo(ctx, &models.SessionStatistics{Session: session, Attempts: attempts})
	if err != nil {
		return nil, err
	}
	byUser := make(map[int64][]models.GiaResultHistory)
	for _, result := range history {
		byUser[result.UserID] = append(byUser[result.UserID], result)
	}
	rows := make([][]string, 0, len(learners))
	for _, learner := range learners {
		if learner.attempt == nil || learner.attempt.Status != "completed" {
			continue
		}
		recordBook := strings.TrimSpace(learner.recordBook)
		if recordBook == "" {
			recordBook = "—"
		}
		rows = append(rows, []string{
			strconv.Itoa(len(rows) + 1), learner.groupCode, recordBook, learner.fullName,
			fmt.Sprintf("%.0f", attemptScorePercent(*learner.attempt)),
			giaHistoryText(byUser[learner.userID], *learner.attempt),
		})
	}
	fields := map[string]string{
		"gia_statement": "true", "test_title": session.Test.Title,
		"gia_specialty": specialty,
		"gia_date":      date,
	}
	return s.documents.GenerateTemplateDocument(ctx, userID, kind, fields, map[string][][]string{"students": rows})
}

// GiaStatementInfo returns only earlier completed results for students in
// this authorized session. Both Word export and the print view use this data.
func (s *TestService) GiaStatementInfo(ctx context.Context, stats *models.SessionStatistics) ([]models.GiaResultHistory, string, string, error) {
	if stats == nil || stats.Session.Test.Type != "gia" {
		return nil, "", "", utils.ErrInvalidTest
	}
	ids := make([]int64, 0, len(stats.Attempts))
	current := make(map[int64]time.Time, len(stats.Attempts))
	var before time.Time
	for _, attempt := range stats.Attempts {
		if attempt.Status != "completed" {
			continue
		}
		ids = append(ids, attempt.UserID)
		at := giaAttemptTime(attempt)
		current[attempt.UserID] = at
		if at.After(before) {
			before = at
		}
	}
	history, err := s.storage.GiaResultHistory(ctx, stats.Session.ID, stats.Session.Test, ids, before)
	if err != nil {
		return nil, "", "", fmt.Errorf("load previous GIA results: %w", err)
	}
	previous := make([]models.GiaResultHistory, 0, len(history))
	for _, result := range history {
		if at, ok := current[result.UserID]; ok && result.ResultAt.Before(at) {
			previous = append(previous, result)
		}
	}
	return previous, giaStatementSpecialty(stats.Session), time.Now().In(documentLocation).Format("02.01.2006"), nil
}

func giaAttemptTime(attempt models.Attempt) time.Time {
	if attempt.CompletedAt != nil {
		return *attempt.CompletedAt
	}
	return attempt.StartedAt
}

func giaHistoryText(history []models.GiaResultHistory, current models.Attempt) string {
	currentTime := giaAttemptTime(current)
	lines := make([]string, 0, len(history)+1)
	for _, result := range history {
		if !result.ResultAt.Before(currentTime) {
			continue
		}
		lines = append(lines, fmt.Sprintf("%s — %.0f", result.ResultAt.In(documentLocation).Format("02.01.2006"), attemptScorePercent(models.Attempt{CorrectCount: result.CorrectCount, TotalCount: result.TotalCount, ScorePercent: result.ScorePercent})))
	}
	if len(lines) == 0 {
		return ""
	}
	lines = append(lines, fmt.Sprintf("%s — %.0f", currentTime.In(documentLocation).Format("02.01.2006"), attemptScorePercent(current)))
	return strings.Join(lines, "\n")
}

func giaStatementSpecialty(session models.Session) string {
	for _, target := range session.Targets {
		if specialty, _ := normalizeStatementSpecialty(target.Specialty); specialty != "" {
			return specialty
		}
	}
	// The faculty code identifies a degree program in the MDM catalog.
	switch session.Test.FacultyCode {
	case 10:
		return "Лечебное дело"
	case 11:
		return "Медицинская биохимия"
	case 20:
		return "Педиатрия"
	case 30:
		return "Стоматология"
	case 40, 60:
		return "Фармация"
	case 55:
		return "Клиническая психология"
	case 56, 57:
		return "Социальная работа"
	case 62:
		return "Стоматология профилактическая"
	case 64:
		return "Стоматология ортопедическая"
	case 71:
		return "Сестринское дело"
	}
	return ""
}

func (s *TestService) sessionDocumentLearners(ctx context.Context, userID int64, session models.Session, testType string, attempts []models.Attempt) ([]documentLearner, error) {
	byID := make(map[int64]*models.Attempt, len(attempts))
	for i := range attempts {
		byID[attempts[i].UserID] = &attempts[i]
	}
	if session.TargetScope == "student" {
		if len(session.Students) > 0 {
			learners := make([]documentLearner, 0, len(session.Students))
			for i := range session.Students {
				student := &session.Students[i]
				learners = append(learners, documentLearner{userID: student.UserID, fullName: student.FullName, recordBook: student.RecordBook, groupCode: student.GroupCode, attempt: byID[student.UserID]})
			}
			return learners, nil
		}
		name := strings.TrimSpace(session.StudentFullName)
		if name == "" {
			name = fmt.Sprintf("Студент · ID %d", session.StudentUserID)
		}
		return []documentLearner{{userID: session.StudentUserID, fullName: name, recordBook: session.StudentRecordBook, groupCode: session.StudentGroupCode, attempt: byID[session.StudentUserID]}}, nil
	}
	groups := []string(nil)
	if session.TargetScope == "groups" {
		for _, target := range session.Targets {
			groups = append(groups, target.GroupCode)
		}
	}
	students, err := s.mdm.MDMStudentGroupMembersList(ctx, userID, session.Test.FacultyCode, session.Test.Course, groups, testType)
	if err != nil {
		return nil, err
	}
	learners := make([]documentLearner, 0, len(students)+len(attempts))
	seen := map[int64]bool{}
	for _, student := range students {
		learners = append(learners, documentLearner{userID: student.UserID, fullName: student.FullName, recordBook: student.RecordBook, groupCode: student.GroupCode, attempt: byID[student.UserID]})
		seen[student.UserID] = true
	}
	for _, student := range session.Students {
		if !seen[student.UserID] {
			learners = append(learners, documentLearner{userID: student.UserID, fullName: student.FullName, recordBook: student.RecordBook, groupCode: student.GroupCode, attempt: byID[student.UserID]})
			seen[student.UserID] = true
		}
	}
	for i := range attempts {
		a := &attempts[i]
		if !seen[a.UserID] {
			learners = append(learners, documentLearner{userID: a.UserID, fullName: fmt.Sprintf("Студент · ID %d", a.UserID), groupCode: a.GroupCode, attempt: a})
		}
	}
	return learners, nil
}
func sessionAudience(s models.Session) string {
	switch s.TargetScope {
	case "course":
		return "Весь курс"
	case "student":
		if len(s.Students) > 0 {
			names := make([]string, 0, len(s.Students))
			for _, student := range s.Students {
				names = append(names, strings.TrimSpace(student.FullName+" · "+student.GroupCode))
			}
			return strings.Join(names, ", ")
		}
		return strings.TrimSpace(s.StudentFullName + " · " + s.StudentGroupCode)
	default:
		groups := make([]string, 0, len(s.Targets))
		for _, t := range s.Targets {
			groups = append(groups, t.GroupCode)
		}
		if len(groups) == 0 {
			return "Группы не указаны"
		}
		return "Группы: " + strings.Join(groups, ", ")
	}
}
func disciplineLabel(d, s string) string {
	switch strings.ToLower(strings.TrimSpace(d)) {
	case "anatomy":
		return "Анатомия"
	case "pathophysiology":
		return "Патофизиология"
	case "physiology":
		return "Физиология"
	case "pedagogy":
		return "Педагогика и методика преподавания"
	default:
		if strings.TrimSpace(s) != "" {
			return strings.TrimSpace(s)
		}
		return strings.TrimSpace(d)
	}
}
func facultyLabel(c int32) string {
	switch c {
	case 10, 11:
		return "Лечебный факультет"
	case 20:
		return "Педиатрический факультет"
	case 30:
		return "Стоматологический факультет"
	case 40:
		return "Фармацевтический факультет"
	case 55:
		return "Факультет клинической психологии"
	case 56, 57, 71:
		return "Медико-гуманитарный факультет"
	case 60, 62, 64:
		return "Медико-фармацевтический колледж"
	default:
		return fmt.Sprintf("Факультет %d", c)
	}
}
func courseLabel(c int32) string { return fmt.Sprintf("%d курс", c) }
func gradeTitle(score float64, t models.Test) string {
	switch {
	case score >= float64(t.ExcellentFromPercent):
		return "Отлично"
	case score >= float64(t.GoodFromPercent):
		return "Хорошо"
	case score >= float64(t.SatisfactoryFromPercent):
		return "Удовлетворительно"
	default:
		return "Неудовлетворительно"
	}
}
func formatDocumentTime(t *time.Time) string {
	if t == nil {
		return "—"
	}
	return t.In(documentLocation).Format("02.01.2006 15:04")
}

func attemptScorePercent(attempt models.Attempt) float64 {
	if attempt.Session.Test.Type == "pre_exam" {
		return attempt.ScorePercent
	}
	if attempt.TotalCount > 0 {
		return float64(attempt.CorrectCount) * 100 / float64(attempt.TotalCount)
	}
	return attempt.ScorePercent
}

func abbreviatedGradeTitle(score float64, test models.Test) string {
	switch gradeTitle(score, test) {
	case "Отлично":
		return "Отл."
	case "Удовлетворительно":
		return "Удовл."
	case "Неудовлетворительно":
		return "Неудовл."
	default:
		return "Хорошо"
	}
}

type statementGroupStats struct {
	code        string
	correct     int
	total       int
	completed   int
	gradePoints int
	grades      [4]int
	relative    bool
	scoreSum    float64
}

func examStatementSummaryRows(learners []documentLearner, test models.Test, overallLabel string, precise bool) [][]string {
	groups := make(map[string]*statementGroupStats)
	overall := &statementGroupStats{code: overallLabel, relative: test.Type == "pre_exam"}
	for _, learner := range learners {
		code := strings.TrimSpace(learner.groupCode)
		if code == "" {
			code = "—"
		}
		group := groups[code]
		if group == nil {
			group = &statementGroupStats{code: code, relative: test.Type == "pre_exam"}
			groups[code] = group
		}
		if learner.attempt == nil || learner.attempt.Status != "completed" {
			continue
		}
		addStatementResult(group, *learner.attempt, test)
		addStatementResult(overall, *learner.attempt, test)
	}
	codes := make([]string, 0, len(groups))
	for code := range groups {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	rows := make([][]string, 0, len(codes)+1)
	for _, code := range codes {
		rows = append(rows, statementSummaryRow(groups[code], precise))
	}
	rows = append(rows, statementSummaryRow(overall, precise))
	return rows
}

func addStatementResult(group *statementGroupStats, attempt models.Attempt, test models.Test) {
	group.scoreSum += attempt.ScorePercent
	group.correct += int(attempt.CorrectCount)
	group.total += int(attempt.TotalCount)
	group.completed++
	switch gradeTitle(attempt.ScorePercent, test) {
	case "Отлично":
		group.grades[0]++
		group.gradePoints += 5
	case "Хорошо":
		group.grades[1]++
		group.gradePoints += 4
	case "Удовлетворительно":
		group.grades[2]++
		group.gradePoints += 3
	default:
		group.grades[3]++
		group.gradePoints += 2
	}
}

func statementNumber(value float64) string {
	text := strconv.FormatFloat(value, 'f', 2, 64)
	text = strings.TrimRight(strings.TrimRight(text, "0"), ".")
	return strings.ReplaceAll(text, ".", ",")
}

func statementSummaryRow(group *statementGroupStats, precise bool) []string {
	correct := "—"
	average := "—"
	if group.relative && group.completed > 0 {
		correct = statementNumber(group.scoreSum/float64(group.completed)) + "%"
	} else if group.total > 0 {
		correct = statementNumber(float64(group.correct)*100/float64(group.total)) + "%"
	}
	if group.completed > 0 {
		average = statementNumber(float64(group.gradePoints) / float64(group.completed))
	}
	distribution := make([]string, 4)
	for i, count := range group.grades {
		percent := 0.0
		if group.completed > 0 {
			percent = float64(count) * 100 / float64(group.completed)
		}
		if precise {
			distribution[i] = fmt.Sprintf("%d(%s%%)", count, statementNumber(percent))
		} else {
			distribution[i] = fmt.Sprintf("%d(%d%%)", count, int(math.Round(percent)))
		}
	}
	return []string{group.code, correct, average, distribution[0], distribution[1], distribution[2], distribution[3]}
}

func examStatementHeading(session models.Session) string {
	semester, specialty, form := "", "", ""
	for _, target := range session.Targets {
		if semester == "" && strings.TrimSpace(target.Semester) != "" {
			semester = strings.TrimSpace(target.Semester)
			semester = strings.TrimSpace(strings.TrimSuffix(strings.ToLower(semester), "семестр"))
		}
		if specialty == "" && strings.TrimSpace(target.Specialty) != "" {
			specialty, form = normalizeStatementSpecialty(target.Specialty)
		}
	}
	title := "Ведомость тестирования"
	if semester != "" {
		title += " за " + semester + " семестр"
	}
	if specialty != "" {
		title += " по специальности " + specialty
	}
	if form != "" {
		title += " (" + form + " форма обучения)"
	}
	return title
}

func normalizeStatementSpecialty(value string) (string, string) {
	specialty := strings.TrimSpace(value)
	parts := strings.Fields(specialty)
	if len(parts) > 1 && len(parts[0]) == 8 && strings.Count(parts[0], ".") == 2 {
		specialty = strings.TrimSpace(strings.TrimPrefix(specialty, parts[0]))
	}
	lower := strings.ToLower(specialty)
	for _, suffix := range []struct{ text, form string }{
		{"очно-заочное", "очно-заочная"},
		{"заочное", "заочная"},
		{"очное", "очная"},
		{"очно-заочная", "очно-заочная"},
		{"заочная", "заочная"},
		{"очная", "очная"},
	} {
		if strings.HasSuffix(lower, suffix.text) {
			return strings.TrimSpace(specialty[:len(specialty)-len(suffix.text)]), suffix.form
		}
	}
	return specialty, ""
}

func statementDate(session models.Session) time.Time {
	if session.OpensAt != nil {
		return session.OpensAt.In(documentLocation)
	}
	return session.CreatedAt.In(documentLocation)
}

func preExamStatementHeading(session models.Session) string {
	// Faculty codes identify individual programs in the MDM catalog.
	programs := map[int32]struct{ name, form, level string }{
		10: {"Лечебное дело", "очная", "высшее образование"},
		11: {"Медицинская биохимия", "очная", "высшее образование"},
		20: {"Педиатрия", "очная", "высшее образование"},
		30: {"Стоматология", "очная", "высшее образование"},
		40: {"Фармация", "очная", "высшее образование"},
		55: {"Клиническая психология", "очная", "высшее образование"},
		56: {"Социальная работа", "очная", "высшее образование"},
		57: {"Социальная работа", "заочная", "высшее образование"},
		60: {"Фармация", "очная", "среднее профессиональное образование"},
		62: {"Стоматология профилактическая", "очная", "среднее профессиональное образование"},
		64: {"Стоматология ортопедическая", "очная", "среднее профессиональное образование"},
		71: {"Сестринское дело", "очно-заочная", "высшее образование"},
	}
	semester := 0
	for _, target := range session.Targets {
		parts := strings.Fields(strings.TrimSpace(target.Semester))
		if len(parts) > 0 {
			if value, err := strconv.Atoi(parts[0]); err == nil && value > 0 {
				semester = value
				break
			}
		}
	}
	date := statementDate(session)
	if semester == 0 && session.Test.Course > 0 && !date.IsZero() {
		semester = int(session.Test.Course)*2 - 1
		if date.Month() >= time.February && date.Month() < time.September {
			semester++
		}
	}
	title := "Ведомость тестирования"
	if semester > 0 {
		title += fmt.Sprintf(" за %d семестр", semester)
	}
	program, ok := programs[session.Test.FacultyCode]
	if ok {
		title += fmt.Sprintf(" по специальности (%d) %s (%s форма обучения) - %s", session.Test.FacultyCode, program.name, program.form, program.level)
	}
	return title
}

func preExamVariantTitle(session models.Session) string {
	title := strings.TrimSpace(session.Test.Title)
	if len(title) >= 5 && title[2] == '/' {
		if _, err := strconv.Atoi(title[:2] + title[3:5]); err == nil {
			return title
		}
	}
	date := statementDate(session)
	if date.IsZero() || title == "" {
		return title
	}
	year := date.Year()
	if date.Month() < time.September {
		year--
	}
	return fmt.Sprintf("%02d/%02d %s", year%100, (year+1)%100, title)
}
