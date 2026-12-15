package grpc

import (
	"testing"

	"dvgmu/api/internal/modules/campus/test/domain/models"
)

func TestStudentSessionDoesNotExposeRoster(t *testing.T) {
	session := models.Session{
		ID: 7, TargetScope: "student", StudentUserID: 1, StudentRecordBook: "2024001",
		Students: []models.SessionStudent{{UserID: 1, RecordBook: "2024001"}, {UserID: 2, RecordBook: "2024002"}},
	}
	student := toProtoStudentSession(&models.StudentSession{Session: session}).Session
	if student.Id != session.ID || student.Student != nil || len(student.Students) > 0 {
		t.Fatalf("student session: %v", student)
	}
	staff := toProtoSession(&session)
	if staff.GetStudent().GetRecordBook() != "2024001" || len(staff.Students) != 2 {
		t.Fatalf("staff session: %v", staff)
	}
}

func TestStudentSessionKeepsAttemptSettingsAfterSessionEdit(t *testing.T) {
	session := models.Session{DurationMinutes: 10, QuestionCount: 1}
	item := models.StudentSession{
		Session: session,
		Attempt: &models.Attempt{Status: "in_progress", DurationMinutes: 60, QuestionIDs: []int64{12, 14}},
	}
	if got := toProtoStudentSession(&item).Session; got.DurationMinutes != 60 || got.QuestionCount != 2 {
		t.Fatalf("started attempt: %v", got)
	}
	item.Attempt = nil
	if got := toProtoStudentSession(&item).Session; got.DurationMinutes != 10 || got.QuestionCount != 1 {
		t.Fatalf("new attempt: %v", got)
	}
}
