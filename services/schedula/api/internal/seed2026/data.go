package seed2026

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"dvgmu/schedula/internal/service"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
)

//go:embed schedule.csv
var schedule string

type entry struct {
	source, subject                   string
	department, start, hours, planned int32
	kind                              enums.EventType
	audiences                         []*pb.Audience
	dates                             []string
	starts                            []int32
	first, last                       string
}

var theoryEnds = map[string][]string{
	"10": {"2026-12-24", "2027-01-21", "2027-01-18", "2027-01-20", "2027-01-19", "2027-01-12"},
	"20": {"2026-12-18", "2027-01-19", "2027-01-14", "2027-01-09", "2026-12-12", "2027-01-15"},
	"30": {"2027-01-19", "2027-01-19", "2027-01-21", "2026-12-19", "2027-01-18"},
	"40": {"2027-01-14", "2027-01-14", "2027-01-21", "2027-01-21", "2026-12-22"},
	"11": {"2027-01-26", "2027-01-21", "2027-01-21", "2027-01-18", "2027-01-13", "2026-12-29"},
}

func readEntries() ([]entry, error) {
	rows, err := csv.NewReader(strings.NewReader(schedule)).ReadAll()
	if err != nil {
		return nil, err
	}
	if len(rows) < 2 || strings.Join(rows[0], ",") != "source,groups,kind,subject,department,start,hours,planned,dates,note" {
		return nil, fmt.Errorf("неверный формат schedule.csv")
	}
	kinds := map[string]enums.EventType{
		"lecture": enums.EventType_EVENT_TYPE_LECTURE,
		"class":   enums.EventType_EVENT_TYPE_CLASS,
		"lab":     enums.EventType_EVENT_TYPE_LAB,
		"cycle":   enums.EventType_EVENT_TYPE_CYCLE,
	}
	var entries []entry
	for _, r := range rows[1:] {
		start, err := time.Parse("15:04", r[5])
		dep, depErr := strconv.ParseInt(r[4], 10, 32)
		hours, hourErr := strconv.ParseInt(r[6], 10, 32)
		planned, planErr := strconv.ParseInt(r[7], 10, 32)
		e := entry{
			source: r[0], kind: kinds[r[2]], subject: r[3], department: int32(dep),
			start: int32(start.Hour()*60 + start.Minute()), hours: int32(hours), planned: int32(planned),
			dates: strings.Fields(r[8]), first: firstDay, last: lastDay,
		}
		if err != nil || depErr != nil || hourErr != nil || planErr != nil || !service.IsDepartment(e.department) ||
			e.kind == 0 || e.subject == "" || e.source == "" || hours < 1 || planned < hours || strings.TrimSpace(r[1]) == "" {
			return nil, fmt.Errorf("%s · проверьте параметры нагрузки", e.source)
		}
		for _, code := range strings.Fields(r[1]) {
			if _, err := strconv.ParseUint(code, 10, 32); err != nil || len(code) != 5 || code[2] < '1' || code[2] > '6' {
				return nil, fmt.Errorf("%s · неверная группа %s", e.source, code)
			}
			course := int32(code[2] - '0')
			ends := theoryEnds[code[:2]]
			if int(course) > len(ends) {
				return nil, fmt.Errorf("%s · нет графика обучения для %s", e.source, code)
			}
			e.last = min(e.last, ends[course-1])
			e.audiences = append(e.audiences, &pb.Audience{Group: code, Course: course})
		}
		e.starts = make([]int32, len(e.dates))
		for i, token := range e.dates {
			e.starts[i] = e.start
			day, at, custom := strings.Cut(token, "@")
			if custom {
				t, err := time.Parse("15:04", at)
				if err != nil || e.kind == enums.EventType_EVENT_TYPE_CYCLE {
					return nil, fmt.Errorf("%s · неверное время %s", e.source, token)
				}
				e.starts[i] = int32(t.Hour()*60 + t.Minute())
				e.dates[i] = day
			}
			d, err := time.Parse(time.DateOnly, day)
			if err != nil || day < firstDay || day > e.last || d.Weekday() == time.Sunday || i > 0 && (day < e.dates[i-1] || day == e.dates[i-1] && e.starts[i] <= e.starts[i-1]) {
				return nil, fmt.Errorf("%s · неверная дата %s", e.source, day)
			}
		}
		if e.kind == enums.EventType_EVENT_TYPE_CYCLE {
			if len(e.dates) == 0 || planned < int64(len(e.dates)) || planned > hours*int64(len(e.dates)) {
				return nil, fmt.Errorf("%s · проверьте часы цикла", e.source)
			}
		} else if planned%hours != 0 || planned < int64(len(e.dates))*hours {
			return nil, fmt.Errorf("%s · проверьте часы занятия", e.source)
		}
		entries = append(entries, e)
	}
	return entries, nil
}

func checkGroups(entries []entry, groups []service.Group) (int, error) {
	expected := map[string]int32{}
	for _, e := range entries {
		for _, a := range e.audiences {
			expected[a.Group] = a.Course
		}
	}
	byCode := map[string][]service.Group{}
	for _, g := range groups {
		byCode[g.Code] = append(byCode[g.Code], g)
	}
	var missing []string
	for code, course := range expected {
		seen := map[string]bool{}
		valid := true
		for _, g := range byCode[code] {
			prefix := fmt.Sprint(g.Faculty)
			allowed := prefix == code[:2] || code == "10503" && prefix == "11"
			if !allowed || g.Course != course || g.Count <= 0 || seen[prefix] {
				valid = false
				break
			}
			seen[prefix] = true
		}
		if !valid || !seen[code[:2]] {
			missing = append(missing, code)
		}
	}
	if len(missing) > 0 {
		slices.Sort(missing)
		return 0, fmt.Errorf("MDM · проверьте состав активных групп, курсы и коды направлений (%d из %d): %s", len(missing), len(expected), strings.Join(missing, ", "))
	}
	return len(expected), nil
}

func (r *Report) countSemester(entries []entry) error {
	for _, e := range entries {
		r.PlannedHours += e.planned
		cut, _ := slices.BinarySearch(e.dates, octoberStart)
		if cut > 0 && e.kind == enums.EventType_EVENT_TYPE_CYCLE && e.planned != int32(len(e.dates))*e.hours {
			return fmt.Errorf("%s · проверьте распределение часов сентября", e.source)
		}
		r.SeptemberEvents += cut
		r.SeptemberHours += int32(cut) * e.hours
	}
	return nil
}
