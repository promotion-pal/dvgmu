package curriculum

import (
	"testing"
	"time"

	scheduleenum "fesmu/contract/schedula/enum"
)

func TestPlanRequirements(t *testing.T) {
	from := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	to := from.AddDate(0, 0, 10)
	for _, tc := range []struct {
		name   string
		change func(*CoursePlan)
	}{
		{"missing dates", func(p *CoursePlan) { p.DateFrom = time.Time{} }},
		{"period outside semester", func(p *CoursePlan) { p.DateTo = to.AddDate(0, 0, 1) }},
		{"missing calendar", func(p *CoursePlan) { p.Calendar = nil }},
		{"overlapping weeks", func(p *CoursePlan) { p.Calendar = append(p.Calendar, p.Calendar[0]) }},
		{"missing discipline", func(p *CoursePlan) { p.Disciplines = nil }},
		{"zero hours", func(p *CoursePlan) { p.Disciplines[0].PlannedHours = 0 }},
		{"unknown duration", func(p *CoursePlan) { p.Disciplines[0].HoursPerClass = 6 }},
		{"duplicate group", func(p *CoursePlan) { p.Groups = []string{"401", " 401 "} }},
		{"clinical cycle without subgroup", func(p *CoursePlan) { p.Disciplines[0].Type = scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := CoursePlan{Course: 1, DateFrom: from, DateTo: to, Calendar: []Period{{Type: scheduleenum.PeriodType_PERIOD_TYPE_CLASSES, DateFrom: from, DateTo: to}},
				Disciplines: []Discipline{{ID: "line", SubjectID: "biology", Type: scheduleenum.EventType_EVENT_TYPE_CLASS, InstructorID: "teacher", PlannedHours: 8, HoursPerClass: 2}}}
			if err := p.Validate(from, to, 5); err != nil {
				t.Fatalf("valid plan: %v", err)
			}
			tc.change(&p)
			if err := p.Validate(from, to, 5); err == nil {
				t.Fatal("accepted invalid plan")
			}
		})
	}
}

func TestSeniorThreshold(t *testing.T) {
	for course := int32(1); course <= 6; course++ {
		if IsSenior(course, 0) != (course >= 4) || IsSenior(course, 3) != (course >= 3) {
			t.Fatalf("unexpected classification for course %d", course)
		}
	}
}
