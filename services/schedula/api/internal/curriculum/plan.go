package curriculum

import (
	"errors"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"

	scheduleenum "fesmu/contract/schedula/enum"
)

const CycleHoursPerDay = 16
const DefaultCycleFromCourse = 4

func IsCycle(kind scheduleenum.EventType) bool {
	return kind == scheduleenum.EventType_EVENT_TYPE_CYCLE || kind == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE
}

func HoursLimit(kind scheduleenum.EventType, ordinary int) int {
	if IsCycle(kind) {
		return CycleHoursPerDay
	}
	return ordinary
}

type Faculty struct {
	ID              string
	Name            string
	Revision        int32
	CycleFromCourse int32 `gorm:"->;-:migration"`
}

type CoursePlan struct {
	ID          string
	Revision    int32
	DeletedAt   gorm.DeletedAt
	TermID      string
	FacultyID   string
	Course      int32
	Semester    int32
	DateFrom    time.Time
	DateTo      time.Time
	Groups      []string     `gorm:"serializer:json;type:jsonb"`
	Disciplines []Discipline `gorm:"serializer:json;type:jsonb"`
	Calendar    []Period     `gorm:"serializer:json;type:jsonb"`
}

type Discipline struct {
	InstructorID  string `json:",omitempty"`
	DepartmentID  int32
	Subgroup      string
	ID            string
	SubjectID     string
	Type          scheduleenum.EventType
	PlannedHours  int32
	HoursPerClass int32
}

type Period struct {
	Type     scheduleenum.PeriodType
	DateFrom time.Time
	DateTo   time.Time
}

func (p *CoursePlan) Validate(termFrom, termTo time.Time, durations int) error {
	if p.Course < 1 || p.Course > 6 || p.DateFrom.Before(termFrom) || p.DateTo.After(termTo) || p.DateTo.Before(p.DateFrom) {
		return errors.New("укажите курс от 1 до 6 и период обучения в пределах семестра")
	}
	for i, g := range p.Groups {
		p.Groups[i] = strings.TrimSpace(g)
		if p.Groups[i] == "" || len(p.Groups[i]) > 128 {
			return errors.New("укажите название группы")
		}
	}
	slices.Sort(p.Groups)
	for i := 1; i < len(p.Groups); i++ {
		if p.Groups[i] == p.Groups[i-1] {
			return errors.New("группа указана несколько раз")
		}
	}
	if len(p.Disciplines) == 0 {
		return errors.New("добавьте дисциплину и план часов")
	}
	ids := make(map[string]bool, len(p.Disciplines))
	for _, d := range p.Disciplines {
		if d.ID == "" || len(d.ID) > 128 || ids[d.ID] || d.SubjectID == "" || (d.DepartmentID == 0 && strings.TrimSpace(d.InstructorID) == "") ||
			d.Type < scheduleenum.EventType_EVENT_TYPE_LECTURE || d.Type > scheduleenum.EventType_EVENT_TYPE_CYCLE ||
			d.PlannedHours < 1 || d.HoursPerClass < 1 || int(d.HoursPerClass) > HoursLimit(d.Type, durations) {
			return errors.New("проверьте строки нагрузки, кафедры и академические часы")
		}
		if len(d.Subgroup) > 128 || d.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && d.Subgroup == "" {
			return errors.New("проверьте подгруппу, для клинического цикла она обязательна")
		}
		ids[d.ID] = true
	}
	slices.SortFunc(p.Calendar, func(a, b Period) int { return a.DateFrom.Compare(b.DateFrom) })
	next := p.DateFrom
	for _, span := range p.Calendar {
		if !span.DateFrom.Equal(next) || span.DateTo.Before(span.DateFrom) || span.Type < scheduleenum.PeriodType_PERIOD_TYPE_CLASSES || span.Type > scheduleenum.PeriodType_PERIOD_TYPE_HOLIDAYS {
			return errors.New("укажите вид и последовательные даты каждого периода КУГ")
		}
		next = span.DateTo.AddDate(0, 0, 1)
	}
	if !next.Equal(p.DateTo.AddDate(0, 0, 1)) {
		return errors.New("КУГ должен покрывать весь период обучения")
	}
	return nil
}
