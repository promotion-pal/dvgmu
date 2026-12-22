package service

import (
	"cmp"
	"context"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type slotScope struct {
	reportConflict     bool
	includeDrafts      bool
	move               bool
	departmentMove     bool
	proposal           bool
	groupBreak         bool
	hideDraftConflicts bool
}

var (
	withDraftSlots      = slotScope{includeDrafts: true}
	departmentMoveSlots = slotScope{includeDrafts: true, departmentMove: true, groupBreak: true}
)

func requestSlotScope(department int32, finalApproval bool) slotScope {
	if department != 0 {
		return departmentMoveSlots
	}
	if finalApproval {
		return withDraftSlots
	}
	return slotScope{}
}

func check(ctx context.Context, store *storage.Storage, e models.Event, scope slotScope) ([]*pb.Issue, error) {
	if !e.Timed() {
		return (catalog{}).check(e, nil), nil
	}
	dates := []time.Time{*e.Date}
	rows, err := store.Availability(ctx, dates)
	if err != nil {
		return nil, err
	}
	events, err := store.OccupiedEvents(ctx, dates, scope.includeDrafts)
	if err != nil {
		return nil, err
	}
	return catalogFromRows(rows).checkSlot(e, events, scope), nil
}

func (s *Service) Slots(ctx context.Context, in *rpc.SlotsFetchRequest, canEdit bool) (*rpc.SlotsFetchResponse, error) {
	if err := s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	if in.ExcludeEventId != "" && !canEdit {
		return nil, denied()
	}
	if in.ForProposal && in.ExcludeEventId != "" {
		return nil, invalid("при подборе для нового события нельзя исключить занятие")
	}
	from, to, err := dateRange(in.DateFrom, in.DateTo, 31)
	if err != nil {
		return nil, err
	}
	c, err := eventCatalog(ctx, s.store, in.Details.GetTermId(), in.Details.GetSubjectId(), in.Details.GetRoomId())
	if err != nil {
		return nil, err
	}
	details, err := c.event(in.Details)
	if err != nil {
		return nil, err
	}
	if in.ForProposal && details.Room.Remote() {
		return nil, invalid("выберите очную аудиторию")
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	term := c.terms[details.TermID]
	if from.Before(term.DateFrom) || to.After(term.DateTo) || details.DurationMinutes <= 0 {
		return nil, invalid("укажите длительность и период в пределах семестра")
	}
	var original models.Event
	if in.ExcludeEventId != "" {
		original, err = eventByID(ctx, s.store, in.ExcludeEventId)
		if err != nil {
			return nil, err
		}
		details.ID = original.ID
	}
	var dates []time.Time
	for date := from; !date.After(to); date = date.AddDate(0, 0, 1) {
		dates = append(dates, date)
	}
	rows, err := s.store.Availability(ctx, dates)
	if err != nil {
		return nil, err
	}
	scope := slotScope{includeDrafts: canEdit}
	roster, err := loadPlacementAttendance(ctx, s.store, dates, details.Audiences, groups)
	if err != nil {
		return nil, err
	}
	if in.ForProposal {
		details.DepartmentID = details.Subject.DepartmentID
		scope = slotProposalScope(!canEdit)
	} else if details.ExpectedAttendance == 0 && !slices.ContainsFunc(dates, func(day time.Time) bool {
		return slotAttendance(0, roster[day]) > 0
	}) {
		return nil, invalid("укажите число участников")
	}
	events, err := s.store.OccupiedEvents(ctx, dates, scope.includeDrafts)
	if err != nil {
		return nil, err
	}
	if details.RoomID != nil {
		rows.Rooms = c.Rooms
	} else {
		rows.Rooms, err = s.store.Rooms(ctx)
		if err != nil {
			return nil, err
		}
	}
	return catalogFromRows(rows).availableSlots(details, original, from, to, eventsByDate(events), roster, scope), nil
}

func eventsByDate(events []models.Event) map[time.Time][]models.Event {
	days := make(map[time.Time][]models.Event)
	for _, e := range events {
		if e.Date != nil {
			days[*e.Date] = append(days[*e.Date], e)
		}
	}
	return days
}

func (c catalog) availableSlots(details, original models.Event, from, to time.Time, days map[time.Time][]models.Event, roster map[time.Time]placementAttendance, scope slotScope) *rpc.SlotsFetchResponse {
	scope.reportConflict = true
	rooms := slices.DeleteFunc(slices.Clone(c.Rooms), func(room models.Room) bool { return room.Remote() && !original.Room.Remote() })
	if details.RoomID != nil {
		rooms = []models.Room{details.Room}
	} else if i := slices.IndexFunc(rooms, func(room models.Room) bool { return room.ID == original.Room.ID }); i > 0 {
		preferred := rooms[i]
		copy(rooms[1:i+1], rooms[:i])
		rooms[0] = preferred
	}
	result := &rpc.SlotsFetchResponse{}
	if scope.proposal && details.RoomID == nil {
		total := len(rooms)
		rooms = slices.DeleteFunc(rooms, func(room models.Room) bool { return room.Capacity <= 0 })
		if len(rooms) < total {
			result.Issues = append(result.Issues, &pb.Issue{Type: scheduleenum.IssueType_ISSUE_TYPE_CAPACITY, Message: "Аудитории без указанной вместимости исключены из подбора"})
		}
	}
	starts := slotStarts(rooms, details.DurationMinutes)
	var preferredDate *time.Time
	var preferredStarts []int32
	if original.ID != "" {
		preferred := details
		if !preferred.Timed() {
			preferred = original
		}
		if preferred.Timed() {
			preferredDate = preferred.Date
			preferredStarts = slices.Clone(starts)
			minute := *preferred.StartMinute
			if !slices.Contains(preferredStarts, minute) {
				preferredStarts = append(preferredStarts, minute)
			}
			slices.SortStableFunc(preferredStarts, func(a, b int32) int {
				return cmp.Compare(max(a-minute, minute-a), max(b-minute, minute-b))
			})
		}
	}
	point, siteID := details.MeetingPoint, details.Room.SiteID
	if siteID == "" {
		siteID = original.Room.SiteID
	}
	blockers := make(map[scheduleenum.IssueType]bool)
	requested := details.ExpectedAttendance
	for day := from; !day.After(to); day = day.AddDate(0, 0, 1) {
		if day.Weekday() == time.Sunday {
			kind := scheduleenum.IssueType_ISSUE_TYPE_TIME
			if !blockers[kind] {
				blockers[kind] = true
				result.Issues = append(result.Issues, &pb.Issue{Type: kind, Message: sundayMessage})
			}
			continue
		}
		index := indexDay(days[day])
		var related []models.Event
		dailyStarts := starts
		details.ExpectedAttendance = slotAttendance(requested, roster[day])
		preferredDay := preferredDate != nil && day.Equal(*preferredDate)
		if preferredDay {
			dailyStarts = preferredStarts
		}
		for _, start := range dailyStarts {
			if !withinTeachingDay(start, details.DurationMinutes) {
				continue
			}
			for _, room := range rooms {
				if start < room.OpensAt || start+details.DurationMinutes > room.ClosesAt ||
					(original.Timed() && day.Equal(*original.Date) && start == *original.StartMinute && room.ID == original.Room.ID) {
					continue
				}
				details.Room, details.RoomID, details.Date, details.StartMinute = room, &room.ID, &day, &start
				details.MeetingPoint = point
				if details.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && (point == "" || (siteID != "" && siteID != room.SiteID)) {
					details.MeetingPoint = room.Site.MeetingPoint
				}
				related = index.relatedEvents(details, related)
				issues := c.checkSlot(details, related, scope)
				for _, issue := range issues {
					if !blockers[issue.Type] {
						blockers[issue.Type] = true
						result.Issues = append(result.Issues, issue)
					}
				}
				if len(issues) == 0 {
					result.Slots = append(result.Slots, &pb.Slot{
						Date: day.Format(time.DateOnly), StartMinute: start, DurationMinutes: details.DurationMinutes, Room: roomProto(room),
					})
					if len(result.Slots) == 12 {
						result.Issues = nil
						return result
					}
					if !preferredDay || start != preferredStarts[0] {
						break
					}
				}
			}
		}
	}
	if len(result.Slots) != 0 {
		result.Issues = nil
	} else if len(result.Issues) == 0 {
		result.Issues = []*pb.Issue{{Type: scheduleenum.IssueType_ISSUE_TYPE_AVAILABILITY, Message: "Нет площадок с подходящими часами работы"}}
	}
	return result
}

func withinTeachingDay(start, duration int32) bool {
	return start >= dayStart && start <= dayEnd-duration
}

func academicStarts(duration int32) []int32 {
	var starts []int32
	for start := standardStart; start+duration <= dayEnd; start += 60 {
		starts = append(starts, start)
	}
	return starts
}

func slotStarts(rooms []models.Room, duration int32) []int32 {
	if slices.Contains(AcademicDurations(), duration) {
		return academicStarts(duration)
	}
	var available [1440]bool
	for _, room := range rooms {
		for start := room.OpensAt; start+duration <= room.ClosesAt; start += 15 {
			available[start] = true
		}
	}
	var starts []int32
	for minute, open := range available {
		if open {
			starts = append(starts, int32(minute))
		}
	}
	return starts
}
