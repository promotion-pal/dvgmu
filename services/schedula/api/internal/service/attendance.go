package service

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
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
	var subgroupGroups []string
	for _, a := range audiences {
		if a.Subgroup != "" {
			subgroupGroups = append(subgroupGroups, a.Group)
		}
	}
	var memberships []models.SubgroupMembership
	if len(subgroupGroups) > 0 {
		var err error
		memberships, err = store.SubgroupMembershipsInRange(ctx, subgroupGroups, dates[0], dates[len(dates)-1])
		if err != nil {
			return nil, err
		}
	}
	counts := make(map[time.Time]placementAttendance, len(dates))
	for _, date := range dates {
		subgroups := subgroupCountsOn(memberships, date)
		var attendance placementAttendance
		for _, a := range audiences {
			count := audienceMemberCount(a, groups, subgroups)
			if count == 0 {
				attendance.missing = append(attendance.missing, audienceLabel(a))
			}
			attendance.known += count
		}
		counts[date] = attendance
	}
	return counts, nil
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
	counts := make(map[[2]string]int32)
	for _, m := range memberships {
		if !day.Before(m.DateFrom) && !day.After(m.DateTo) {
			counts[[2]string{m.Group, m.Subgroup}]++
		}
	}
	return counts
}
