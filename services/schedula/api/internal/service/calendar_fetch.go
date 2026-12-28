package service

import (
	"cmp"
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func (s *Service) Schedule(ctx context.Context, input *rpc.ScheduleFetchRequest, actor Actor) (*rpc.ScheduleFetchResponse, error) {
	if input.GetCheckPersonalLessons() {
		hasLessons, err := s.hasPersonalLessons(ctx, actor, time.Now().In(s.location))
		if err != nil {
			return nil, err
		}
		return &rpc.ScheduleFetchResponse{HasPersonalLessons: hasLessons}, nil
	}
	result := &rpc.ScheduleFetchResponse{
		AssignmentDepartments: actor.AssignmentDepartments, CanEdit: actor.CanEdit, CanSearchSlots: actor.CanFindSlots, CanRequestChange: actor.CanRequestChange(),
		CycleDepartments: actor.CycleDepartments(),
		CanPublish:       actor.CanPublish, CanReviewChanges: actor.CanReviewChanges, CanOpenChangeQueue: actor.CanOpenChangeQueue(),
		CanViewReports: actor.CanViewReports, CanEditCatalog: actor.CanEditCatalog,
	}
	if input.GetCapabilitiesOnly() && len(actor.HeadedDepartments) > 0 {
		result.HeadedDepartments = actor.HeadedDepartments
		pending, err := s.store.PendingRoomDepartments(ctx, actor.ID, actor.HeadedDepartments)
		if err != nil {
			return nil, err
		}
		result.PendingRoomDepartments = pending
	}
	if input.GetCapabilitiesOnly() || actor.ChangeReviewOnly {
		return result, nil
	}
	if input.GetUpcomingMakeups() {
		events, err := s.upcomingMakeups(ctx, actor)
		if err != nil {
			return nil, err
		}
		result.UpcomingMakeups = events
		return result, nil
	}
	if input.GetUpcomingMoves() {
		moves, err := s.upcomingMoves(ctx, actor)
		if err != nil {
			return nil, err
		}
		result.UpcomingMoves = moves
		return result, nil
	}
	f := input.GetFilter()
	from, to, err := scheduleRange(f, time.Now().In(s.location))
	if err != nil {
		return nil, err
	}
	week, err := s.weekInRange(ctx, from, to)
	if err != nil {
		return nil, err
	}
	byGroup := input.GetByGroup()
	groupOptionsIncluded := input.GetIncludeGroupOptions() && !actor.personalOnly()
	result.GroupOptionsIncluded = groupOptionsIncluded
	hasAudience := f.GetGroup() != "" || len(f.GetAudiences()) > 0 || f.GetCourse() != 0
	hasRoom := f.GetRoomId() != "" || len(f.GetRoomIds()) > 0
	result.CompactCalendar = input.GetCompactCalendar() && compactCalendarAllowed(actor) &&
		!input.GetPersonal() && !byGroup && !hasAudience && !hasRoom && f.GetSiteId() == "" && f.GetSubgroup() == ""
	snapshot := eventSnapshot
	if result.CompactCalendar {
		snapshot = calendarEventSnapshot
	}
	withDrafts := !byGroup && input.IncludeDrafts && actor.CanSeeDrafts() && !input.Personal
	loadDrafts := withDrafts || !byGroup && groupOptionsIncluded && actor.CanSeeDrafts()
	personal := !byGroup && (actor.personalOnly() || (input.Personal && !hasAudience))
	var scope *storage.CalendarScope
	if !groupOptionsIncluded && !byGroup {
		switch {
		case personal:
			scope = personalCalendar(actor)
		case f.GetGroup() != "":
			scope = &storage.CalendarScope{Groups: []string{f.Group}}
		case len(f.GetAudiences()) == 1 && f.Audiences[0].GetGroup() != "":
			scope = &storage.CalendarScope{Groups: []string{f.Audiences[0].Group}}
		}
	}
	events, err := s.store.Events(ctx, from, to, loadDrafts, scope)
	if err != nil {
		return nil, err
	}
	result.DateFrom, result.DateTo, result.AcademicWeek = from.Format(time.DateOnly), to.Format(time.DateOnly), week
	var memberships []models.SubgroupMembership
	if personal {
		memberships, err = s.scheduleMemberships(ctx, actor)
		if err != nil {
			return nil, err
		}
	}
	groupOptions := make(map[string]map[string]struct{})
	roomOptions := make(map[string]*pb.Room)
	addAudienceOption := func(a models.Audience) {
		if a.Group == "" {
			return
		}
		if groupOptions[a.Group] == nil {
			groupOptions[a.Group] = make(map[string]struct{})
		}
		if a.Subgroup != "" {
			groupOptions[a.Group][a.Subgroup] = struct{}{}
		}
	}
	visibleEvent := func(e models.Event) (models.Event, bool) {
		if onSunday(e) || e.IsMakeup() && (byGroup || personal && !(actor.Teacher && e.HasInstructor(actor.ID))) {
			return e, false
		}
		if byGroup || groupOptionsIncluded {
			for _, audience := range e.Audiences {
				addAudienceOption(audience)
			}
		}
		if byGroup {
			for _, use := range e.RoomUses() {
				r := use.Room
				if roomOptions[r.ID] == nil {
					option := calendarRoomProto(r)
					option.Id = r.ID
					if option.Site != nil {
						option.Site.Id = r.SiteID
					}
					roomOptions[r.ID] = option
				}
			}
			if !hasAudience && !hasRoom {
				return e, false
			}
		}
		if e.Status == draft && !withDrafts {
			return e, false
		}
		if personal {
			e = personalEvent(e, actor, memberships)
		}
		return e, matchesEvent(e, f)
	}
	if !byGroup && actor.CanReadCatalog() {
		result.ArchiveLinks = &rpc.ScheduleArchiveLinks{}
	}
	for _, e := range events {
		if e, visible := visibleEvent(e); visible {
			result.Events = append(result.Events, snapshot(e, e.Status))
			if result.ArchiveLinks != nil && !e.IsMakeup() && e.Timed() && (e.Status == published || e.Status == cancelled) &&
				slices.Contains(s.publicArchiveTerms, e.TermID) {
				result.ArchiveLinks.EventIds = append(result.ArchiveLinks.EventIds, e.ID)
			}
		}
	}
	if personal && actor.Student && len(actor.Groups) > 0 {
		lessons, err := s.store.UnassignedLessons(ctx, actor.Groups, from, to)
		if err != nil {
			return nil, err
		}
		for _, lesson := range lessons {
			lesson = personalEvent(lesson, actor, memberships)
			if matchesEvent(lesson, f) {
				preview := calendarEventSnapshot(lesson, draft)
				preview.UnassignedPreview = true
				result.Events = append(result.Events, preview)
			}
		}
		if len(lessons) > 0 {
			slices.SortFunc(result.Events, func(a, b *pb.Event) int {
				return cmp.Or(strings.Compare(a.Details.Date, b.Details.Date),
					cmp.Compare(a.Details.GetStartMinute(), b.Details.GetStartMinute()), strings.Compare(a.Id, b.Id))
			})
		}
	}
	transfers, err := s.store.Transfers(ctx, from, to, loadDrafts, scope, input.GetTransfersInRange())
	if err != nil {
		return nil, err
	}
	for _, e := range transfers {
		if e, visible := visibleEvent(e); visible {
			status := e.Status
			if status == published {
				status = scheduleenum.EventStatus_EVENT_STATUS_TRANSFER
			}
			result.Transfers = append(result.Transfers, snapshot(e, status))
		}
	}
	if personal {
		if err := s.personalRoomChanges(ctx, result.Events, result.Transfers); err != nil {
			return nil, err
		}
	}
	if !byGroup && (actor.CanEdit && withDrafts || actor.CanViewReports) {
		drafts := make(map[string]bool)
		var ids []string
		for _, items := range [][]*pb.Event{result.Events, result.Transfers} {
			for _, event := range items {
				isDraft := event.Status == draft && withDrafts && actor.CanEdit
				if isDraft || actor.CanViewReports && event.Status == published {
					ids = append(ids, event.Id)
					drafts[event.Id] = isDraft
				}
			}
		}
		if len(ids) > 0 {
			placements, err := s.store.WorkloadPlacements(ctx, ids)
			if err != nil {
				return nil, err
			}
			result.WorkloadHours = make(map[string]int32)
			for _, p := range placements {
				if drafts[p.EventID] {
					result.WorkloadDraftIds = append(result.WorkloadDraftIds, p.EventID)
				} else {
					result.WorkloadHours[p.EventID] = p.Hours
				}
			}
		}
	}
	var periodGroups []string
	if scope != nil {
		if len(scope.Groups) == 0 {
			return result, nil
		}
		periodGroups = scope.Groups
	}
	periods, err := s.store.Periods(ctx, from, to, periodGroups...)
	if err != nil {
		return nil, err
	}
	for _, p := range periods {
		a := models.Audience{Group: p.Group, Subgroup: p.Subgroup, Course: p.Course}
		if byGroup || groupOptionsIncluded {
			addAudienceOption(a)
		}
		if byGroup && !hasAudience {
			continue
		}
		if !matchesAudience(a, f) {
			continue
		}
		if !personal {
			result.Periods = append(result.Periods, periodProto(p))
			continue
		}
		if !actor.Student || !slices.Contains(actor.Groups, a.Group) {
			continue
		}
		if a.Subgroup == "" {
			result.Periods = append(result.Periods, periodProto(p))
			continue
		}
		for _, m := range memberships {
			if a.Group != m.Group || a.Subgroup != m.Subgroup {
				continue
			}
			part := p
			if m.DateFrom.After(part.DateFrom) {
				part.DateFrom = m.DateFrom
			}
			if m.DateTo.Before(part.DateTo) {
				part.DateTo = m.DateTo
			}
			if !part.DateTo.Before(part.DateFrom) && !part.DateFrom.After(to) && !part.DateTo.Before(from) {
				result.Periods = append(result.Periods, periodProto(part))
			}
		}
	}
	if byGroup || groupOptionsIncluded {
		result.GroupOptions = slices.Sorted(maps.Keys(groupOptions))
		result.RoomOptions = sortedOptions(roomOptions)
		for _, group := range result.GroupOptions {
			for _, subgroup := range slices.Sorted(maps.Keys(groupOptions[group])) {
				result.SubgroupOptions = append(result.SubgroupOptions, &pb.Audience{Group: group, Subgroup: subgroup})
			}
		}
	}
	return result, nil
}

func compactCalendarAllowed(actor Actor) bool {
	return actor.CanSeeDrafts() && !actor.Student && !actor.Teacher
}

func (s *Service) CalendarEvent(ctx context.Context, id string, actor Actor) (*pb.Event, error) {
	if !compactCalendarAllowed(actor) {
		return nil, denied()
	}
	event, err := eventByID(ctx, s.store, id)
	if err != nil {
		return nil, err
	}
	if onSunday(event) || (event.Status != draft && event.Status != published && event.Status != cancelled) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("занятие не найдено"))
	}
	status := event.Status
	if status == published && event.Date != nil {
		holiday, err := s.store.FirstHoliday(ctx, []time.Time{*event.Date})
		if err != nil {
			return nil, err
		}
		if holiday != nil {
			status = scheduleenum.EventStatus_EVENT_STATUS_TRANSFER
		}
	}
	return eventSnapshot(event, status), nil
}

func (s *Service) upcomingMoves(ctx context.Context, actor Actor) ([]*pb.Event, error) {
	if !actor.Student && !actor.Teacher {
		return nil, denied()
	}
	from, _ := date(time.Now().In(s.location).Format(time.DateOnly))
	events, err := s.store.UpcomingMoves(ctx, from, personalCalendar(actor))
	if err != nil {
		return nil, err
	}
	memberships, err := s.scheduleMemberships(ctx, actor)
	if err != nil {
		return nil, err
	}
	var moves []*pb.Event
	for _, event := range events {
		if onSunday(event) {
			continue
		}
		event = personalEvent(event, actor, memberships)
		if len(event.Audiences) > 0 || event.IsMakeup() && actor.Teacher && event.HasInstructor(actor.ID) {
			moves = append(moves, eventSnapshot(event, event.Status))
		}
	}
	if err := s.personalRoomChanges(ctx, moves); err != nil {
		return nil, err
	}
	return moves, nil
}

func (s *Service) personalRoomChanges(ctx context.Context, lists ...[]*pb.Event) error {
	events := make(map[string]*pb.Event)
	for _, list := range lists {
		for _, event := range list {
			if event.Status != cancelled && isMove(event.Change) && event.Details.GetRoomId() != "" {
				events[event.Id] = event
			}
		}
	}
	if len(events) == 0 {
		return nil
	}
	changes, err := s.store.CalendarRoomChanges(ctx, slices.Collect(maps.Keys(events)))
	if err != nil {
		return err
	}
	for _, change := range changes {
		event := events[change.EventID]
		if event.Revision == change.EventRevision+1 && event.Details.RoomId == change.RoomID && change.Previous.ID != "" {
			event.Change = scheduleenum.ChangeType_CHANGE_TYPE_ROOM
			event.PreviousRoomLabel = roomLabel(change.Previous)
		}
	}
	return nil
}

func personalCalendar(actor Actor) *storage.CalendarScope {
	p := &storage.CalendarScope{}
	if actor.Teacher {
		p.InstructorID = actor.ID
	}
	if actor.Student {
		p.Groups = actor.Groups
	}
	return p
}

func (s *Service) scheduleMemberships(ctx context.Context, actor Actor) ([]models.SubgroupMembership, error) {
	if !actor.Student || len(actor.Groups) == 0 {
		return nil, nil
	}
	return s.store.SubgroupMemberships(ctx, actor.ID, actor.Groups)
}

func personalEvent(event models.Event, actor Actor, memberships []models.SubgroupMembership) models.Event {
	if !(actor.Teacher && event.HasInstructor(actor.ID)) {
		event.Audiences = slices.DeleteFunc(slices.Clone(event.Audiences), func(a models.Audience) bool {
			return !studentAt(actor, memberships, a, event.Date)
		})
	}
	return event
}

func (s *Service) PublicSchedule(ctx context.Context, in *rpc.PublicScheduleFetchRequest) (*rpc.PublicScheduleFetchResponse, error) {
	f := in.GetFilter()
	if f.GetInstructorId() != "" || f.GetSubgroup() != "" || len(f.GetAudiences()) > 0 {
		return nil, invalid("фильтр доступен в личном кабинете")
	}
	from, to, err := scheduleRange(f, time.Now().In(s.location))
	if err != nil {
		return nil, err
	}
	result := &rpc.PublicScheduleFetchResponse{
		DateFrom: from.Format(time.DateOnly), DateTo: to.Format(time.DateOnly),
	}
	if in.GetFilterOptionsOnly() && in.GetOmitFilterOptions() {
		return nil, invalid("выберите один режим загрузки фильтров")
	}
	if !in.GetOmitFilterOptions() {
		result.GroupOptions = &rpc.PublicScheduleGroupOptions{}
	}
	if len(s.publicArchiveTerms) == 0 {
		return result, nil
	}
	term, err := s.store.PublicArchiveTerm(ctx, from, to, s.publicArchiveTerms)
	if err != nil {
		return nil, err
	}
	if term.ID == "" {
		return result, nil
	}
	result.AcademicWeek = weekInTerm(from, term)
	if !in.GetFilterOptionsOnly() {
		events, err := s.store.PublicArchiveEvents(ctx, from, to, s.publicArchiveTerms, f.GetGroup())
		if err != nil {
			return nil, err
		}
		for _, e := range events {
			if matchesEvent(e, f) {
				result.Events = append(result.Events, publicEventProto(e))
			}
		}
	}
	if result.GroupOptions == nil {
		return result, nil
	}
	options, err := s.store.PublicArchiveOptions(ctx, from, to, s.publicArchiveTerms)
	if err != nil {
		return nil, err
	}
	subjects := make(map[string]*pb.Subject)
	sites, rooms := make(map[string]*pb.PublicOption), make(map[string]*pb.PublicOption)
	for _, subject := range options.Subjects {
		subjects[subject.ID] = subjectProto(subject)
	}
	for _, room := range options.Rooms {
		rooms[room.ID] = &pb.PublicOption{Id: room.ID, Name: room.Name, SiteId: room.SiteID, RoomNumber: room.RoomNumber, Location: room.Location}
		if room.SiteID != "" && sites[room.SiteID] == nil {
			sites[room.SiteID] = &pb.PublicOption{Id: room.SiteID, Name: room.SiteName}
		}
	}
	result.Subjects = sortedOptions(subjects)
	result.Sites = sortedOptions(sites)
	result.Rooms = sortedOptions(rooms)
	slices.Sort(options.Groups)
	result.GroupOptions.Groups = options.Groups
	return result, nil
}

func sortedOptions[T interface {
	GetId() string
	GetName() string
}](options map[string]T) []T {
	return slices.SortedFunc(maps.Values(options), func(a, b T) int {
		return cmp.Or(strings.Compare(a.GetName(), b.GetName()), strings.Compare(a.GetId(), b.GetId()))
	})
}

func matchesEvent(e models.Event, f *pb.ScheduleFilter) bool {
	return (f.GetInstructorId() == "" || e.HasInstructor(f.GetInstructorId())) &&
		(f.GetSubjectId() == "" || f.GetSubjectId() == e.SubjectID) &&
		((f.GetSiteId() == "" && f.GetRoomId() == "" && len(f.GetRoomIds()) == 0) || slices.ContainsFunc(e.RoomUses(), func(use models.EventRoom) bool {
			return (f.GetSiteId() == "" || f.GetSiteId() == use.Room.SiteID) && (f.GetRoomId() == "" || f.GetRoomId() == use.RoomID) && (len(f.GetRoomIds()) == 0 || slices.Contains(f.GetRoomIds(), use.RoomID))
		})) &&
		(f.GetType() == 0 || f.GetType() == e.Type) &&
		(len(f.GetTypes()) == 0 || slices.Contains(f.GetTypes(), e.Type)) &&
		(e.IsMakeup() && matchesAudience(models.Audience{}, f) ||
			slices.ContainsFunc(e.Audiences, func(a models.Audience) bool { return matchesAudience(a, f) }))
}

func matchesAudience(a models.Audience, f *pb.ScheduleFilter) bool {
	return (f.GetGroup() == "" || f.GetGroup() == a.Group) &&
		(f.GetSubgroup() == "" || f.GetSubgroup() == a.Subgroup) &&
		(f.GetCourse() == 0 || f.GetCourse() == a.Course) &&
		(len(f.GetAudiences()) == 0 || slices.ContainsFunc(f.GetAudiences(), func(selected *pb.Audience) bool {
			return selected.GetGroup() == a.Group && (selected.GetSubgroup() == "" || selected.GetSubgroup() == a.Subgroup)
		}))
}

func studentAt(actor Actor, memberships []models.SubgroupMembership, a models.Audience, day *time.Time) bool {
	if !actor.Student || !slices.Contains(actor.Groups, a.Group) {
		return false
	}
	if a.Subgroup == "" {
		return true
	}
	return day != nil && slices.ContainsFunc(memberships, func(m models.SubgroupMembership) bool {
		return m.Group == a.Group && m.Subgroup == a.Subgroup && !day.Before(m.DateFrom) && !day.After(m.DateTo)
	})
}

func (s *Service) hasPersonalLessons(ctx context.Context, actor Actor, now time.Time) (bool, error) {
	scope := personalCalendar(actor)
	if scope.InstructorID == "" && len(scope.Groups) == 0 {
		return false, nil
	}
	memberships, err := s.scheduleMemberships(ctx, actor)
	if err != nil {
		return false, err
	}
	year := now.Year()
	if now.Month() < time.September {
		year--
	}
	since := time.Date(year, time.September, 1, 0, 0, 0, 0, time.UTC)
	return s.store.HasPersonalLessons(ctx, scope, since, func(e models.Event) bool {
		if actor.Teacher && e.HasInstructor(actor.ID) {
			return true
		}
		return !e.IsMakeup() && slices.ContainsFunc(e.Audiences, func(a models.Audience) bool {
			return studentAt(actor, memberships, a, e.Date)
		})
	})
}
