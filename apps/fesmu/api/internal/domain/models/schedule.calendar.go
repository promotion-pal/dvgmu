package models

import (
	"slices"
	"time"

	"github.com/google/uuid"

	entity "fesmu/contract/fesmu/entity/v1"
	enum "fesmu/contract/fesmu/enum/v1"
)

type scheduleCalendarSeries struct {
	id     string
	dates  []string
	weekly bool
}

const scheduleCalendarMaxDays = 400

func (s *Schedule) PreserveCalendarOccurrences(previous *Schedule) error {
	var before, after entity.ScheduleTimetable
	if err := scheduleUnmarshaler.Unmarshal([]byte(previous.Body), &before); err != nil {
		return err
	}
	if err := scheduleUnmarshaler.Unmarshal([]byte(s.Body), &after); err != nil {
		return err
	}
	previousSeries := make(map[string]scheduleCalendarSeries)
	for _, series := range scheduleCalendarSeriesFor(&before) {
		previousSeries[series.id] = series
	}
	overrides := make(map[[2]string]string)
	for _, occurrence := range before.GetCalendarOccurrences() {
		overrides[[2]string{occurrence.GetSeriesId(), occurrence.GetDate()}] = occurrence.GetKey()
	}
	after.CalendarOccurrences = nil
	for _, current := range scheduleCalendarSeriesFor(&after) {
		old := previousSeries[current.id]
		if len(old.dates) != 0 {
			after.CalendarOccurrences = append(after.CalendarOccurrences, preserveSeriesKeys(old, current, overrides)...)
		}
	}
	if len(after.CalendarOccurrences) == 0 {
		return nil
	}
	body, err := scheduleMarshaler.Marshal(&after)
	if err == nil {
		s.Body = string(body)
	}
	return err
}

func preserveSeriesKeys(old, current scheduleCalendarSeries, overrides map[[2]string]string) []*entity.ScheduleCalendarOccurrence {
	oldKeys := make(map[string]string, len(old.dates))
	reserved := make(map[string]bool, len(old.dates))
	for i, date := range old.dates {
		key := overrides[[2]string{old.id, date}]
		if key == "" {
			key = defaultCalendarKey(old.id, date, i)
		}
		oldKeys[date] = key
		reserved[key] = true
	}
	keys := make([]string, len(current.dates))
	assign := func(index int, oldDate string) {
		keys[index] = oldKeys[oldDate]
		delete(oldKeys, oldDate)
	}
	for i, date := range current.dates {
		if oldKeys[date] != "" {
			assign(i, date)
		}
	}
	if old.weekly && current.weekly {
		byWeek := make(map[time.Time]string, len(oldKeys))
		for date := range oldKeys {
			byWeek[calendarMonday(date)] = date
		}
		for i, date := range current.dates {
			if oldDate := byWeek[calendarMonday(date)]; keys[i] == "" && oldDate != "" {
				assign(i, oldDate)
			}
		}
	}
	if index := slices.Index(keys, ""); len(oldKeys) == 1 && index >= 0 && !slices.Contains(keys[index+1:], "") {
		for date := range oldKeys {
			assign(index, date)
		}
	}
	var result []*entity.ScheduleCalendarOccurrence
	for i, date := range current.dates {
		fallback := defaultCalendarKey(current.id, date, i)
		if keys[i] == "" && reserved[fallback] {
			keys[i] = "occurrence:" + uuid.NewString()
		}
		if keys[i] != "" && keys[i] != fallback {
			result = append(result, &entity.ScheduleCalendarOccurrence{SeriesId: current.id, Date: date, Key: keys[i]})
		}
	}
	return result
}

func defaultCalendarKey(series, date string, index int) string {
	if index == 0 {
		return series
	}
	return series + ":" + date
}

func calendarMonday(date string) time.Time {
	day, _ := scheduleParseDate(date)
	return day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
}

func scheduleCalendarSeriesFor(t *entity.ScheduleTimetable) []scheduleCalendarSeries {
	from, err := scheduleParseDate(t.GetSemester().GetStart())
	if err != nil {
		return nil
	}
	to, err := scheduleParseDate(t.GetSemester().GetEnd())
	if err != nil || to.Before(from) {
		return nil
	}
	if end := from.AddDate(0, 0, scheduleCalendarMaxDays-1); t.GetFormat() != enum.ScheduleFormat_SCHEDULE_FORMAT_CYCLES && to.After(end) {
		to = end
	}
	first, last := from.Format(time.DateOnly), to.Format(time.DateOnly)
	filterDates := func(dates []string) []string {
		days := slices.DeleteFunc(slices.Clone(dates), func(day string) bool { return day < first || day > last })
		slices.Sort(days)
		return slices.Compact(days)
	}
	var result []scheduleCalendarSeries
	if t.GetFormat() == enum.ScheduleFormat_SCHEDULE_FORMAT_CYCLES {
		for _, lecture := range t.GetLectures() {
			result = append(result, scheduleCalendarSeries{id: "lecture:" + lecture.GetId(), dates: filterDates(lecture.GetDates())})
		}
		return result
	}

	days := make(map[int32][2][]string)
	firstWeekday := (int(from.Weekday()) + 6) % 7
	for date, offset := from, 0; !date.After(to); date, offset = date.AddDate(0, 0, 1), offset+1 {
		day := date.Format(time.DateOnly)
		if slices.ContainsFunc(t.GetPeriods(), func(period *entity.SchedulePeriod) bool {
			kind := period.GetKind()
			return kind >= enum.SchedulePeriodKind_SCHEDULE_PERIOD_KIND_PRACTICE &&
				kind <= enum.SchedulePeriodKind_SCHEDULE_PERIOD_KIND_HOLIDAY && period.GetFrom() <= day && day <= period.GetTo()
		}) {
			continue
		}
		weekday := int32((firstWeekday+offset)%7 + 1)
		parity := (firstWeekday + offset) / 7 % 2
		pair := days[weekday]
		pair[parity] = append(pair[parity], day)
		days[weekday] = pair
	}
	for _, entry := range t.GetEntries() {
		series := scheduleCalendarSeries{id: "weekly:" + entry.GetId(), weekly: len(entry.GetDates()) == 0}
		if series.weekly {
			pair := days[entry.GetWeekday()]
			switch entry.GetWeeks() {
			case enum.ScheduleWeeks_SCHEDULE_WEEKS_NUMERATOR:
				series.dates = pair[0]
			case enum.ScheduleWeeks_SCHEDULE_WEEKS_DENOMINATOR:
				series.dates = pair[1]
			default:
				series.dates = slices.Concat(pair[0], pair[1])
				slices.Sort(series.dates)
			}
		} else {
			series.dates = filterDates(entry.GetDates())
		}
		result = append(result, series)
	}
	return result
}
