package service

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	rpc "fesmu/contract/schedula/service"
)

const (
	dayStart   int32 = 510
	dayEnd     int32 = 1335
	groupBreak int32 = 10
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

func (p *placementPeriod) groupDateSlot(d time.Time, start int32, group string, details bool) *rpc.GroupSlot {
	slot := &rpc.GroupSlot{}
	end := start + p.base.DurationMinutes
	event := p.base
	event.Date = &d
	day := d.Format(time.DateOnly)
	if holiday := p.catalog.holidays[d]; holiday != "" {
		slot.Blocker = holiday
		return slot
	}
	count := p.attendanceByDate[d]
	if (event.ExpectedAttendance == 0 && len(count.missing) > 0) || (event.ExpectedAttendance > 0 && event.ExpectedAttendance < count.known) {
		slot.Blocker = "проверьте число участников"
		return slot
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
			if space < groupBreak {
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
	case start < dayStart || start > dayEnd-p.base.DurationMinutes:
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

func (s *Service) GroupWeek(ctx context.Context, in *rpc.GroupWeekFetchRequest) (*rpc.GroupWeekFetchResponse, error) {
	view := groupWeek
	if in.PreviewStart != nil {
		if weekday := in.GetDay().GetRepeat().GetWeekday(); weekday < 1 || weekday > 6 {
			return nil, invalid("выберите учебный день недели")
		}
		view = groupDay
	}
	groups, err := s.placementGroups(ctx, in.Day)
	if err != nil {
		return nil, err
	}
	p, err := loadPlacementPeriod(ctx, s.store, in.Day, groups, view)
	if err != nil {
		return nil, err
	}
	if !slices.ContainsFunc(p.base.Audiences, func(a models.Audience) bool { return a.Group == in.Group }) {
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
	starts := map[int32]bool{510: true, 620: true, 730: true, 840: true, 950: true, 1060: true, 1170: true}
	if in.CustomStart != nil && *in.CustomStart >= dayStart && *in.CustomStart < dayEnd {
		starts[*in.CustomStart] = true
	}
	var byDay [7][]time.Time
	for _, d := range p.dates {
		byDay[d.Weekday()] = append(byDay[d.Weekday()], d)
	}
	for weekday := 1; weekday <= 6; weekday++ {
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
				if slices.ContainsFunc(e.Audiences, func(a models.Audience) bool { return a.Group == in.Group }) {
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
		var best *rpc.GroupSlot
		capacity := min(int32(len(dates)), p.remaining/p.item.HoursPerClass)
		var bestCount int32
		if capacity > 0 && (in.AllowPartial || capacity == int32(len(dates))) {
			for t := dayStart; t+p.base.DurationMinutes <= dayEnd; t++ {
				candidate := p.groupSlot(dates, t, in.Group, false, in.AllowPartial)
				count := min(capacity, candidate.AvailableCount)
				if candidate.Blocker == "" && (best == nil || count > bestCount || count == bestCount && candidate.Idle < best.Idle) {
					bestCount = count
					best = candidate
					if bestCount == capacity && best.Idle == 0 {
						break
					}
				}
			}
		}
		if best != nil {
			day.BestStart = &best.Start
			starts[best.Start] = true
		}
	}
	if in.PreviewStart == nil {
		times := slices.Sorted(maps.Keys(starts))
		for _, day := range out.Days {
			for _, t := range times {
				day.Slots = append(day.Slots, p.groupSlot(byDay[day.Weekday], t, in.Group, false, in.AllowPartial))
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
