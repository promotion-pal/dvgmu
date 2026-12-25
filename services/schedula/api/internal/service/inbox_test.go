package service

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
)

func TestScheduleDeadline(t *testing.T) {
	loc := time.FixedZone("Vladivostok", 10*3600)
	slot := func(day int, start int32) models.Event {
		date := time.Date(2026, 12, day, 0, 0, 0, 0, time.UTC)
		return models.Event{Date: &date, StartMinute: &start, DurationMinutes: 90}
	}
	original, moved := slot(24, 600), slot(25, 510)
	removed := original
	removed.Status = cancelled
	for _, tc := range []struct {
		name   string
		change models.Change
		want   string
	}{
		{"moved", models.Change{Before: original, After: moved}, "2026-12-25T00:00:00Z"},
		{"cancelled", models.Change{Before: original, After: models.Event{Status: removed.Status}}, "2026-12-24T01:30:00Z"},
		{"cycle", models.Change{After: original, CycleEvents: []models.Event{slot(29, 480), moved}}, "2026-12-28T23:30:00Z"},
	} {
		if got := scheduleDeadline(tc.change, loc).AsTime().Format(time.RFC3339); got != tc.want {
			t.Errorf("%s: %s", tc.name, got)
		}
	}
}
