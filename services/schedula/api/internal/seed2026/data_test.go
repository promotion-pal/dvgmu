package seed2026

import (
	"slices"
	"strings"
	"testing"

	"dvgmu/schedula/internal/service"
	enums "fesmu/contract/schedula/enum"
)

func TestSeedCoverage(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	sources := map[string]bool{}
	groups := map[string]bool{}
	var cycles, days, placed int
	for _, e := range entries {
		if e.kind == enums.EventType_EVENT_TYPE_CYCLE {
			if e.start != 9*60 {
				t.Errorf("%s: cycle starts at %d", e.source, e.start)
			}
			cycles++
			days += len(e.dates)
		} else {
			sources[e.source] = true
			placed += len(e.dates)
		}
		for _, a := range e.audiences {
			groups[a.Group] = true
		}
	}
	if len(entries) != 2581 || len(groups) != 231 || cycles != 964 || days != 8187 || placed != 21772 || len(sources) != 1450 || sources["осень 2026!AH14"] {
		t.Fatalf("entries %d, groups %d, cycles %d, days %d, placed %d, cells %d", len(entries), len(groups), cycles, days, placed, len(sources))
	}
	if _, err := checkGroups(entries, []service.Group{{Code: "10401", Faculty: 10, Course: 5, Count: 12}}); err == nil || !strings.Contains(err.Error(), "10401") {
		t.Fatalf("wrong course: %v", err)
	}
}

func TestAutumnDatesAndTimes(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		cell, date string
		start      int32
	}{
		{"BD11", "2026-09-01", 510}, {"BE11", "2026-09-08", 510},
		{"Z13", "2026-09-01", 795}, {"Z14", "2026-09-01", 910},
		{"BL17", "2026-09-30", 480}, {"AP90", "2026-11-02", 900},
		{"BG61", "2027-01-13", 770}, {"AV81", "2027-01-09", 640},
		{"AU61", "2027-01-18", 640}, {"AT61", "2027-01-19", 480},
		{"X55", "2026-09-03", 995}, {"X55", "2026-10-06", 510},
		{"BR31", "2026-09-04", 770}, {"BU101", "2026-11-18", 820},
		{"BO115", "2026-09-03", 945}, {"BO115", "2026-10-30", 900},
		{"BY95", "2026-09-02", 510}, {"BY119", "2026-09-01", 770},
		{"AZ17", "2026-12-12", 770}, {"BG63", "2026-12-25", 480},
		{"BU105", "2027-01-21", 510}, {"BU111", "2026-09-04", 540},
	} {
		var starts []int32
		for _, e := range entries {
			if e.source == "осень 2026!"+tc.cell {
				for i, day := range e.dates {
					if day == tc.date {
						starts = append(starts, e.starts[i])
					}
				}
			}
		}
		if !slices.Equal(starts, []int32{tc.start}) {
			t.Errorf("%s on %s: %v", tc.cell, tc.date, starts)
		}
	}
}

func TestAutumnGroupIntervals(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	type interval struct {
		start, end int32
		cell       string
	}
	days := map[string][]interval{}
	durations := service.AcademicDurations()
	var unplaced, planned int32
	var pending, missing, short int
	for _, e := range entries {
		planned += e.planned
		duration := int32(300)
		if e.kind != enums.EventType_EVENT_TYPE_CYCLE {
			duration = durations[e.hours-1]
			left := e.planned - int32(len(e.dates))*e.hours
			if left > 0 {
				pending++
				missing += int(left / e.hours)
				unplaced += left
			}
		}
		for i, day := range e.dates {
			for _, a := range e.audiences {
				key := a.Group + " " + day
				lesson := interval{e.starts[i], e.starts[i] + duration, e.source}
				for _, other := range days[key] {
					gap := max(lesson.start-other.end, other.start-lesson.end)
					if gap < 0 {
						t.Fatalf("%s: %s overlaps %s", key, e.source, other.cell)
					}
					if gap < 10 {
						short++
					}
				}
				days[key] = append(days[key], lesson)
			}
		}
	}
	if planned != 104529 || unplaced != 135 || pending != 37 || missing != 50 || short != 43 {
		t.Fatalf("planned %d, unplaced %d, pending %d, missing %d, short breaks %d", planned, unplaced, pending, missing, short)
	}
	for _, tc := range []struct {
		key    string
		starts []int32
	}{
		{"11101 2026-12-02", []int32{510, 640, 885}},
		{"11301 2026-10-30", []int32{540, 650, 885}},
	} {
		var starts []int32
		for _, lesson := range days[tc.key] {
			starts = append(starts, lesson.start)
		}
		slices.Sort(starts)
		if !slices.Equal(starts, tc.starts) {
			t.Errorf("%s: %v", tc.key, starts)
		}
	}
}
