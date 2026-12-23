package service

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	rpc "fesmu/contract/schedula/service"
)

const (
	dayStart      int32 = 7 * 60
	standardStart int32 = 8*60 + 30
	dayEnd        int32 = 22 * 60
	groupBreak    int32 = 10
)

func updateGap(g *rpc.DayGap, start, end, otherStart, otherEnd int32) {
	if before := start - otherEnd; before >= 0 && (g.Before == nil || before < *g.Before) {
		g.Before = &before
	}
	if after := otherStart - end; after >= 0 && (g.After == nil || after < *g.After) {
		g.After = &after
	}
}

func audienceLabel(a models.Audience) string {
	if a.Subgroup != "" {
		return a.Group + " / " + a.Subgroup
	}
	return a.Group
}

func (p *placementPeriod) groupDateBlocker(d time.Time) string {
	if holiday := p.catalog.holidays[d]; holiday != "" {
		return holiday
	}
	count := p.attendanceByDate[d]
	if (p.base.ExpectedAttendance == 0 && len(count.missing) > 0) || (p.base.ExpectedAttendance > 0 && p.base.ExpectedAttendance < count.known) {
		return "проверьте число участников"
	}
	return ""
}

func (p *placementPeriod) groupDateSlot(d time.Time, start int32, group string, details bool) *rpc.GroupSlot {
	slot := &rpc.GroupSlot{}
	if slot.Blocker = p.groupDateBlocker(d); slot.Blocker != "" {
		return slot
	}
	end := start + p.base.DurationMinutes
	event := p.base
	event.Date = &d
	if slices.ContainsFunc(p.occupied[d], func(other models.Event) bool {
		return cycleDayConflict(event, other)
	}) {
		slot.Blocker = cycleDayOccupied
		return slot
	}
	var day string
	if details {
		day = d.Format(time.DateOnly)
	}
	for _, a := range event.Audiences {
		if reason := p.catalog.periodProblem(event, a); reason != "" {
			slot.Blocker = audienceLabel(a) + " · " + reason
			return slot
		}
		gap := rpc.DayGap{}
		for _, other := range p.occupied[d] {
			if !slices.ContainsFunc(other.Audiences, func(b models.Audience) bool { return audiencesOverlap(a, b) }) {
				continue
			}
			space := max(start-other.EndMinute(), *other.StartMinute-end)
			sameImport := p.importAuthor != "" && other.AuthorID == p.importAuthor && other.Status == draft
			if space < 0 || !sameImport && space < groupBreak {
				reason := "занята"
				if space >= 0 {
					reason = fmt.Sprintf("перерыв %d мин при минимуме %d мин", space, groupBreak)
				}
				slot.Blocker = audienceLabel(a) + " · " + reason + " · " + clock(*other.StartMinute) + "–" + clock(other.EndMinute())
				return slot
			}
			updateGap(&gap, start, end, *other.StartMinute, other.EndMinute())
		}
		if group == "" || group == a.Group {
			slot.Idle = max(slot.Idle, gap.GetBefore()+gap.GetAfter())
		}
		if details {
			gap.Date = day
			gap.Audience = audienceLabel(a)
			slot.Gaps = append(slot.Gaps, &gap)
		}
	}
	return slot
}

func (p *placementPeriod) groupSlot(dates []time.Time, start int32, group string, details, partial bool) *rpc.GroupSlot {
	slot := &rpc.GroupSlot{Start: start}
	required := len(dates)
	if partial {
		required = 1
	}
	switch {
	case len(dates) == 0:
		slot.Blocker = "В этот день нет занятий на выбранных неделях"
	case !withinTeachingDay(start, p.base.DurationMinutes):
		slot.Blocker = "Занятие выходит за границы учебного дня"
	case int32(required)*p.item.HoursPerClass > p.remaining:
		slot.Blocker = fmt.Sprintf("Нужно %d ак. ч. (%d × %d), в остатке %d ак. ч.", int32(required)*p.item.HoursPerClass, required, p.item.HoursPerClass, p.remaining)
	}
	if slot.Blocker != "" {
		return slot
	}
	limit := p.remaining / p.item.HoursPerClass
	var firstBlocker string
	for _, d := range dates {
		result := p.groupDateSlot(d, start, group, details)
		if result.Blocker != "" {
			day := d.Format(time.DateOnly)
			if firstBlocker == "" {
				firstBlocker = day + " · " + result.Blocker
			}
			if !partial {
				slot.Blocker = firstBlocker
				return slot
			}
			if details {
				if slot.DateBlockers == nil {
					slot.DateBlockers = make(map[string]string)
				}
				slot.DateBlockers[day] = result.Blocker
			}
			continue
		}
		slot.AvailableCount++
		if slot.AvailableCount <= limit {
			slot.Idle = max(slot.Idle, result.Idle)
		}
		slot.Gaps = append(slot.Gaps, result.Gaps...)
	}
	if slot.AvailableCount == 0 {
		slot.Blocker = firstBlocker
	}
	return slot
}

type groupInterval struct{ start, end int32 }

func scoreGroupIntervals(scores []int32, duration int32, intervals []groupInterval, visible bool) {
	last := dayStart + int32(len(scores)) - 1
	next, previousEnd := dayStart, int32(-1)
	for _, other := range intervals {
		lastBeforeNext := min(last, other.start-duration-groupBreak)
		if visible {
			for minute := next; minute <= lastBeforeNext; minute++ {
				if i := minute - dayStart; scores[i] >= 0 {
					idle := other.start - minute - duration
					if previousEnd >= 0 {
						idle += minute - previousEnd
					}
					scores[i] = max(scores[i], idle)
				}
			}
		}
		next = max(next, lastBeforeNext+1)
		lastBlocked := min(last, other.end+groupBreak-1)
		for ; next <= lastBlocked; next++ {
			scores[next-dayStart] = -1
		}
		if next > last {
			return
		}
		previousEnd = max(previousEnd, other.end)
	}
	if visible && previousEnd >= 0 {
		for minute := next; minute <= last; minute++ {
			if i := minute - dayStart; scores[i] >= 0 {
				scores[i] = max(scores[i], minute-previousEnd)
			}
		}
	}
}

func (p *placementPeriod) groupDateScores(d time.Time, group string, scores []int32) bool {
	if p.groupDateBlocker(d) != "" {
		return false
	}
	event := p.base
	event.Date = &d
	occupied := p.occupied[d]
	if slices.ContainsFunc(occupied, func(other models.Event) bool {
		return cycleDayConflict(event, other)
	}) {
		return false
	}
	intervals := make([]groupInterval, 0, len(occupied))
	for _, a := range event.Audiences {
		if p.catalog.periodProblem(event, a) != "" {
			return false
		}
		intervals = intervals[:0]
		for _, other := range occupied {
			if slices.ContainsFunc(other.Audiences, func(b models.Audience) bool { return audiencesOverlap(a, b) }) {
				intervals = append(intervals, groupInterval{*other.StartMinute, other.EndMinute()})
			}
		}
		slices.SortFunc(intervals, func(a, b groupInterval) int { return cmp.Compare(a.start, b.start) })
		scoreGroupIntervals(scores, event.DurationMinutes, intervals, group == "" || group == a.Group)
	}
	return true
}

type groupStartScore struct{ available, idle int32 }

func (p *placementPeriod) groupStartScores(ctx context.Context, dates []time.Time, group string, partial bool) ([]groupStartScore, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	limit, last := p.remaining/p.item.HoursPerClass, dayEnd-p.base.DurationMinutes
	if len(dates) == 0 || last < dayStart || limit < 1 || !partial && limit < int32(len(dates)) {
		return nil, nil
	}
	scores := make([]groupStartScore, last-dayStart+1)
	daily := make([]int32, len(scores))
	for _, d := range dates {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		clear(daily)
		if !p.groupDateScores(d, group, daily) {
			continue
		}
		for i, idle := range daily {
			if idle < 0 {
				continue
			}
			score := &scores[i]
			score.available++
			if score.available <= limit {
				score.idle = max(score.idle, idle)
			}
		}
	}
	return scores, nil
}

func bestGroupStart(scores []groupStartScore, capacity, required int32) *int32 {
	var bestCount, bestIdle int32
	var best int32
	for i, score := range scores {
		count := min(capacity, score.available)
		start := dayStart + int32(i)
		preferStandard := best < standardStart && start >= standardStart
		if count >= required && (count > bestCount || count == bestCount && (score.idle < bestIdle || score.idle == bestIdle && preferStandard)) {
			best = start
			bestCount, bestIdle = count, score.idle
			if count == capacity && score.idle == 0 && start >= standardStart {
				break
			}
		}
	}
	if best == 0 {
		return nil
	}
	return &best
}

func (p *placementPeriod) groupWeekSlot(dates []time.Time, start int32, group string, partial bool, scores []groupStartScore) *rpc.GroupSlot {
	if i := start - dayStart; i >= 0 && int(i) < len(scores) {
		score := scores[i]
		if score.available > 0 && (partial || score.available == int32(len(dates))) {
			return &rpc.GroupSlot{Start: start, AvailableCount: score.available, Idle: score.idle}
		}
		if partial {
			dates = dates[:1]
		}
	}
	return p.groupSlot(dates, start, group, false, partial)
}

func (s *Service) GroupWeek(ctx context.Context, in *rpc.GroupWeekFetchRequest) (*rpc.GroupWeekFetchResponse, error) {
	view := groupWeek
	if in.PreviewStart != nil {
		if weekday := in.GetDay().GetRepeat().GetWeekday(); weekday < 1 || weekday > 6 {
			return nil, invalid("выберите учебный день недели")
		}
		view = groupDay
	}
	groups, err := s.placementGroups(ctx, in.Day, true)
	if err != nil {
		return nil, err
	}
	p, err := loadPlacementPeriod(ctx, s.store, in.Day, groups, view)
	if err != nil {
		return nil, err
	}
	if in.Group != "" && !slices.ContainsFunc(p.base.Audiences, func(a models.Audience) bool { return a.Group == in.Group }) {
		return nil, invalid("выберите группу нагрузки")
	}
	var resourceDays map[time.Time][]models.Event
	if in.PreviewStart == nil {
		instructors, rooms := map[string]bool{}, map[string]bool{}
		for _, day := range p.occupied {
			for _, e := range day {
				for _, id := range e.InstructorIDs() {
					instructors[id] = true
				}
				for _, a := range e.RoomUses() {
					rooms[a.RoomID] = true
				}
			}
		}
		if len(instructors)+len(rooms) > 0 {
			events, err := s.store.PlannerEvents(ctx, p.dates, nil, slices.Collect(maps.Keys(instructors)), slices.Collect(maps.Keys(rooms)))
			if err != nil {
				return nil, err
			}
			resourceDays = eventsByDate(events)
		}
	}
	out := &rpc.GroupWeekFetchResponse{RemainingHours: &p.remaining}
	starts := map[int32]bool{
		standardStart: true, 620: true, 730: true, 840: true, 950: true, 1060: true, 1170: true,
		10*60 + 40: true, 12*60 + 50: true, 14*60 + 45: true, 16*60 + 35: true,
	}
	if in.CustomStart != nil && *in.CustomStart >= dayStart && *in.CustomStart < dayEnd {
		starts[*in.CustomStart] = true
	}
	var byDay [7][]time.Time
	var scoresByDay [7][]groupStartScore
	for _, d := range p.dates {
		byDay[d.Weekday()] = append(byDay[d.Weekday()], d)
	}
	for weekday := 1; weekday <= 6; weekday++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		dates := byDay[weekday]
		day := &rpc.GroupDay{Weekday: int32(weekday)}
		if in.PreviewStart != nil && day.Weekday != in.Day.Repeat.Weekday {
			continue
		}
		for _, d := range dates {
			day.Dates = append(day.Dates, d.Format(time.DateOnly))
			if in.PreviewStart != nil {
				continue
			}
			for _, e := range p.occupied[d] {
				if e.CycleID == nil && (in.Group == "" || slices.ContainsFunc(e.Audiences, func(a models.Audience) bool { return a.Group == in.Group })) {
					snapshot := eventSnapshot(e, e.Status)
					snapshot.AssignmentWarnings = resourceWarnings(e, resourceDays[d])
					day.Events = append(day.Events, snapshot)
					for _, t := range []int32{*e.StartMinute, e.EndMinute()} {
						if t >= dayStart && t < dayEnd {
							starts[t] = true
						}
					}
				}
			}
		}
		out.Days = append(out.Days, day)
		if in.PreviewStart != nil {
			day.Slots = []*rpc.GroupSlot{p.groupSlot(dates, *in.PreviewStart, in.Group, true, in.AllowPartial)}
			continue
		}
		scores, err := p.groupStartScores(ctx, dates, in.Group, in.AllowPartial)
		if err != nil {
			return nil, err
		}
		scoresByDay[weekday] = scores
		capacity := min(int32(len(dates)), p.remaining/p.item.HoursPerClass)
		required := int32(len(dates))
		if in.AllowPartial {
			required = 1
		}
		if best := bestGroupStart(scores, capacity, required); best != nil {
			day.BestStart = best
			starts[*best] = true
		}
	}
	if in.PreviewStart == nil {
		times := slices.Sorted(maps.Keys(starts))
		for _, day := range out.Days {
			for _, t := range times {
				if err := ctx.Err(); err != nil {
					return nil, err
				}
				day.Slots = append(day.Slots, p.groupWeekSlot(byDay[day.Weekday], t, in.Group, in.AllowPartial, scoresByDay[day.Weekday]))
			}
		}
	}
	return out, nil
}

func sameMembers(events []models.Event, refs []*rpc.WorkloadRef) bool {
	if len(events) != len(refs) {
		return false
	}
	versions := map[string]int32{}
	for _, ref := range refs {
		versions[ref.GetId()] = ref.GetRevision()
	}
	for _, e := range events {
		if versions[e.ID] != e.Revision {
			return false
		}
	}
	return true
}
