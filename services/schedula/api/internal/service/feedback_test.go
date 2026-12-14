package service

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
)

func TestFeedbackOpensAtScheduledEndInUniversityTimezone(t *testing.T) {
	location, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		t.Fatal(err)
	}
	date := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	event := models.Event{Date: &date, StartMinute: new(int32(8*60 + 30)), DurationMinutes: 100}
	end := time.Date(2026, 12, 1, 0, 10, 0, 0, time.UTC)
	if feedbackEnded(event, end.Add(-time.Nanosecond), location) {
		t.Fatal("feedback opened before the scheduled end")
	}
	if !feedbackEnded(event, end, location) {
		t.Fatal("feedback did not open at the scheduled end")
	}
}
