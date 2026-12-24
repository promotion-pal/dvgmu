package seed2026

import (
	"slices"
	"strings"
	"testing"

	"dvgmu/schedula/internal/service"
	pb "fesmu/contract/schedula/entity"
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
	if len(entries) != 2581 || len(groups) != 231 || cycles != 964 || days != 8187 || placed != 21771 || len(sources) != 1450 || sources["осень 2026!AH14"] {
		t.Fatalf("entries %d, groups %d, cycles %d, days %d, placed %d, cells %d", len(entries), len(groups), cycles, days, placed, len(sources))
	}
	if _, err := checkGroups(entries, []service.Group{{Code: "10401", Faculty: 10, Course: 5, Count: 12}}); err == nil || !strings.Contains(err.Error(), "10401") {
		t.Fatalf("wrong course: %v", err)
	}
}

func TestMixedGroupRoster(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	entries = slices.DeleteFunc(entries, func(e entry) bool { return e.audiences[0].Group != "10503" })
	primary := service.Group{Code: "10503", Faculty: 10, Course: 5, Count: 10}
	secondary := service.Group{Code: "10503", Faculty: 11, Course: 5, Count: 1}
	for _, groups := range [][]service.Group{{primary}, {primary, secondary}, {secondary, primary}} {
		if n, err := checkGroups(entries, groups); err != nil || n != 1 {
			t.Fatalf("group 10503: %d, %v", n, err)
		}
	}
	wrongCourse, empty, unknown := secondary, secondary, secondary
	wrongCourse.Course, empty.Count, unknown.Faculty = 4, 0, 0
	for _, groups := range [][]service.Group{{secondary}, {primary, primary}, {primary, secondary, secondary}, {primary, wrongCourse}, {primary, empty}, {primary, unknown}} {
		if _, err := checkGroups(entries, groups); err == nil {
			t.Errorf("accepted invalid roster: %+v", groups)
		}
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
	if planned != 104520 || unplaced != 127 || pending != 35 || missing != 48 || short != 43 {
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

func TestPediatricBiochemistry(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	for group, extra := range map[string]string{
		"20203": "2027-01-16", "20210": "2027-01-09", "20211": "2027-01-09", "20212": "2027-01-16",
	} {
		var dates []string
		var planned int32
		for _, e := range entries {
			if e.subject != "Биохимия" || e.kind != enums.EventType_EVENT_TYPE_LAB || e.audiences[0].Group != group {
				continue
			}
			if len(e.audiences) != 1 || e.hours != 3 {
				t.Fatalf("%s: unexpected lab %s", group, e.source)
			}
			planned += e.planned
			for i, day := range e.dates {
				dates = append(dates, day)
				if day == extra && e.starts[i] != 640 {
					t.Errorf("%s: %s starts at %d", group, day, e.starts[i])
				}
			}
		}
		if planned != 57 || len(dates) != 19 || !slices.Contains(dates, extra) ||
			slices.Contains(dates, "2027-01-09") == slices.Contains(dates, "2027-01-16") {
			t.Errorf("%s: planned %d, dates %v", group, planned, dates)
		}
	}
}

func TestAlternatingCareAndStatehood(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		cells, care, statehood string
	}{
		{"X7 Y7 AK7 AL7", "09-14 09-28 10-12 10-26 11-09 11-23", "09-07 09-21 10-05 10-19 11-02 11-16 11-30 12-07 12-14 12-21"},
		{"AF13 AG13 AO13 AP13", "09-01 09-15 09-29 10-13 10-27 11-10", "09-08 09-22 10-06 10-20 11-03 11-17 11-24 12-01 12-08 12-15"},
		{"AM19 AN19", "09-02 09-16 09-30 10-14 10-28 11-11", "09-09 09-23 10-07 10-21 11-18 12-02 12-09 12-16 12-23"},
		{"AD25 AE25", "09-03 09-17 10-01 10-15 10-29 11-12", "09-10 09-24 10-08 10-22 11-05 11-19 11-26 12-03 12-10 12-17"},
	} {
		for _, cell := range strings.Fields(tc.cells) {
			want := map[string]string{"Основы общего ухода за больными": tc.care, "Основы российской государственности": tc.statehood}
			for _, e := range entries {
				if e.source != "осень 2026!"+cell {
					continue
				}
				dates := strings.ReplaceAll(strings.Join(e.dates, " "), "2026-", "")
				if expected, ok := want[e.subject]; !ok || dates != expected {
					t.Errorf("%s: %s %s", cell, e.subject, dates)
				}
				delete(want, e.subject)
			}
			if len(want) != 0 {
				t.Errorf("%s: missing %v", cell, want)
			}
		}
	}
}

func TestCyclePairs(t *testing.T) {
	cycle := func(code string) entry {
		return entry{subject: "Урология", department: 24, kind: enums.EventType_EVENT_TYPE_CYCLE,
			audiences: []*pb.Audience{{Group: code, Course: 4}}, start: 540, hours: 6, planned: 16,
			dates: []string{"2026-10-05", "2026-10-06", "2026-10-07"}, starts: []int32{540, 540, 540}}
	}
	first, second := cycle("10401"), cycle("10402")
	shared := cycle("10403")
	shared.audiences = append(shared.audiences, cycle("10404").audiences...)
	subgroup := cycle("10402")
	subgroup.audiences[0].Subgroup = "1"
	partial, plan, start, hours, department, course, lecture := second, second, second, second, second, cycle("10502"), second
	partial.dates = []string{"2026-10-05", "2026-10-07", "2026-10-08"}
	plan.planned, start.start, hours.hours, department.department = 18, 600, 8, 25
	course.audiences[0].Course = 5
	lecture.kind = enums.EventType_EVENT_TYPE_LECTURE
	for _, tc := range []struct {
		name string
		rows []entry
		pair bool
	}{
		{"exact", []entry{first, second}, true},
		{"partial", []entry{first, partial}, false},
		{"overlap with pair", []entry{first, second, partial}, true},
		{"duplicate", []entry{first, first}, false},
		{"repeated key", []entry{first, second, second}, false},
		{"three", []entry{first, second, cycle("10403")}, false},
		{"four across courses", []entry{first, second, course, plan}, false},
		{"existing shared", []entry{first, shared}, false},
		{"subgroup", []entry{first, subgroup}, false},
		{"different plan", []entry{first, plan}, false},
		{"different duration", []entry{first, hours}, false},
		{"different start", []entry{first, start}, false},
		{"different department", []entry{first, department}, false},
		{"different course", []entry{first, course}, false},
		{"different faculty", []entry{first, cycle("20402")}, false},
		{"lecture", []entry{first, lecture}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var report Report
			_, indices := report.lectureWorkloads(tc.rows)
			report.pairCycles(tc.rows, indices)
			for i, got := range indices {
				want := []int{i}
				if tc.pair && i == 0 {
					want = []int{0, 1}
				} else if tc.pair && i == 1 {
					want = nil
				}
				if !slices.Equal(got, want) {
					t.Fatalf("row %d: got %v, want %v", i, got, want)
				}
			}
		})
	}
}

func TestCycleBalancesByGroup(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	var report Report
	loads, indices := report.lectureWorkloads(entries)
	report.pairCycles(entries, indices)
	seen := map[int]bool{}
	var pairs, events, groupDays, hours, groupHours int
	for i, e := range entries {
		if e.kind != enums.EventType_EVENT_TYPE_CYCLE || len(indices[i]) == 0 {
			continue
		}
		if len(indices[i]) == 2 {
			pairs++
		}
		events += len(e.dates)
		hours += int(e.planned)
		for _, j := range indices[i] {
			w := loads[j]
			if seen[j] || w.subject != e.subject || w.department != e.department || w.planned != e.planned ||
				w.hours != e.hours || !slices.Equal(w.dates, e.dates) || !slices.Equal(w.starts, e.starts) {
				t.Fatalf("incorrect charge %s for %s", w.source, e.source)
			}
			seen[j] = true
			groupDays += len(e.dates)
			groupHours += int(e.planned)
		}
	}
	if len(seen) != 964 || pairs != 348 || events != 5394 || groupDays != 8187 || hours != 28832 || groupHours != 44044 {
		t.Fatalf("loads %d, pairs %d, events %d/%d, hours %d/%d", len(seen), pairs, events, groupDays, hours, groupHours)
	}
}
