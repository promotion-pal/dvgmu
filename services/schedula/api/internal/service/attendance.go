package service

import (
	"context"
	"maps"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	scheduleenum "fesmu/contract/schedula/enum"
)

type Group struct {
	Code    string
	Course  int32
	Count   int32
	Faculty int32
}

type GroupsFetch func(context.Context) ([]Group, error)

type placementAttendance struct {
	known   int32
	missing []string
}

func loadPlacementAttendance(ctx context.Context, store *storage.Storage, dates []time.Time, audiences []models.Audience, groups []Group) (map[time.Time]placementAttendance, error) {
	if len(dates) == 0 {
		return nil, nil
	}
	filter := make(subgroupFilter)
	filter.add(audiences)
	memberships, err := filter.memberships(ctx, store, dates[0], dates[len(dates)-1])
	if err != nil {
		return nil, err
	}
	counts := make(map[time.Time]placementAttendance, len(dates))
	var count placementAttendance
	for i, day := range dates {
		if i == 0 || len(memberships) > 0 {
			count = attendanceOn(day, memberships, audiences, groups)
		}
		counts[day] = count
	}
	return counts, nil
}

type subgroupFilter map[string]bool

func (f subgroupFilter) add(audiences []models.Audience) {
	for _, a := range audiences {
		if a.Subgroup != "" {
			f[a.Group] = true
		}
	}
}

func (f subgroupFilter) memberships(ctx context.Context, store *storage.Storage, from, to time.Time) ([]models.SubgroupMembership, error) {
	if len(f) == 0 {
		return nil, nil
	}
	return store.SubgroupMembershipsInRange(ctx, slices.Collect(maps.Keys(f)), from, to)
}

func attendanceOn(day time.Time, memberships []models.SubgroupMembership, audiences []models.Audience, groups []Group) placementAttendance {
	subgroups := subgroupCountsOn(memberships, day)
	var attendance placementAttendance
	for _, a := range audiences {
		count := audienceMemberCount(a, groups, subgroups)
		if count == 0 {
			attendance.missing = append(attendance.missing, audienceLabel(a))
		}
		attendance.known += count
	}
	return attendance
}

func refreshAttendance(ctx context.Context, store *storage.Storage, groups []Group, events []models.Event) error {
	filter := make(subgroupFilter)
	var from, to *time.Time
	for _, event := range events {
		if event.Date == nil {
			continue
		}
		filter.add(event.Audiences)
		if from == nil || event.Date.Before(*from) {
			from = event.Date
		}
		if to == nil || event.Date.After(*to) {
			to = event.Date
		}
	}
	if from == nil {
		return nil
	}
	memberships, err := filter.memberships(ctx, store, *from, *to)
	if err != nil {
		return err
	}
	for i, event := range events {
		if event.DepartmentID != 0 && event.Type != scheduleenum.EventType_EVENT_TYPE_LECTURE &&
			event.AttendanceOverride != nil && *event.AttendanceOverride > 0 && *event.AttendanceOverride == event.ExpectedAttendance &&
			!slices.ContainsFunc(event.Audiences, func(a models.Audience) bool { return a.Subgroup != "" }) {
			continue
		}
		if event.Date != nil {
			roster := attendanceOn(*event.Date, memberships, event.Audiences, groups)
			events[i].ExpectedAttendance = datedAttendance(event, roster)
		}
	}
	return nil
}

func datedAttendance(event models.Event, roster placementAttendance) int32 {
	if event.CycleID != nil {
		return slotAttendance(0, roster)
	}
	requested := event.ExpectedAttendance
	if event.AttendanceOverride != nil {
		requested = *event.AttendanceOverride
	}
	return slotAttendance(requested, roster)
}

func attendance(event models.Event, groups []Group) models.Event {
	if event.ExpectedAttendance != 0 {
		return event
	}
	var count int32
	for _, a := range event.Audiences {
		groupCount := audienceMemberCount(a, groups, nil)
		if groupCount == 0 {
			return event
		}
		count += groupCount
	}
	event.ExpectedAttendance = count
	return event
}

func audienceMemberCount(a models.Audience, groups []Group, subgroups map[[2]string]int32) int32 {
	if a.Subgroup != "" {
		return subgroups[[2]string{a.Group, a.Subgroup}]
	}
	var count int32
	for _, group := range groups {
		if group.Code == a.Group && (group.Course == 0 || group.Course == a.Course) {
			count += group.Count
		}
	}
	return count
}

func subgroupCountsOn(memberships []models.SubgroupMembership, day time.Time) map[[2]string]int32 {
	if len(memberships) == 0 {
		return nil
	}
	counts := make(map[[2]string]int32)
	for _, m := range memberships {
		if !day.Before(m.DateFrom) && !day.After(m.DateTo) {
			counts[[2]string{m.Group, m.Subgroup}]++
		}
	}
	return counts
}
