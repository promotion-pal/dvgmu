package service

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
)

func TestMovedCycleKeepsHoursWithFixedDuration(t *testing.T) {
	schedule := models.CycleSchedule{
		StartMinute: 540, HoursPerDay: 6, FixedDurationMinutes: 300,
		Overrides: map[string]models.CycleTiming{
			"2026-10-14": {Hours: new(int32(4))},
			"2026-10-15": {Hours: new(int32(6))},
		},
	}
	date := time.Date(2026, 10, 15, 0, 0, 0, 0, time.UTC)
	days := []models.Event{
		{ID: "second", Date: &date, StartMinute: new(int32(540)), DurationMinutes: 300},
		{ID: "first", Date: new(date.AddDate(0, 0, 1)), StartMinute: new(int32(600)), DurationMinutes: 300},
	}
	moved := scheduleAfterCycleMove(schedule, days, map[string]string{"first": "2026-10-14", "second": "2026-10-15"})
	last := moved.Overrides["2026-10-16"]
	first := moved.Overrides["2026-10-15"]
	if moved.FixedDurationMinutes != 300 || first.Hours == nil || *first.Hours != 6 ||
		last.Hours == nil || *last.Hours != 4 || last.StartMinute == nil || *last.StartMinute != 600 {
		t.Fatalf("moved cycle: %+v", moved)
	}
}
