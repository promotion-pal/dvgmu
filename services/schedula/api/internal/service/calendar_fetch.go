package service

import (
	"cmp"
	"context"
	"maps"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func (s *Service) Schedule(ctx context.Context, input *rpc.ScheduleFetchRequest, actor Actor) (*rpc.ScheduleFetchResponse, error) {
	result := &rpc.ScheduleFetchResponse{
		AssignmentDepartments: actor.AssignmentDepartments, CanEdit: actor.CanEdit, CanSearchSlots: actor.CanFindSlots, CanRequestChange: actor.CanRequestChange(),
		CanPublish: actor.CanPublish, CanReviewChanges: actor.CanReviewChanges, CanOpenChangeQueue: actor.CanOpenChangeQueue(),
		CanViewReports: actor.CanViewReports, CanEditCatalog: actor.CanEditCatalog,
	}
	if input.GetCapabilitiesOnly() || actor.ChangeReviewOnly {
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
	withDrafts := !byGroup && input.IncludeDrafts && actor.CanSeeDrafts() && !input.Personal
	loadDrafts := withDrafts || !byGroup && groupOptionsIncluded && actor.CanSeeDrafts()
	personal := !byGroup && (actor.personalOnly() || (input.Personal && !hasAudience))
	var scope *storage.PersonalCalendar
	if personal && !groupOptionsIncluded {
		scope = personalCalendar(actor)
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
		if onSunday(e) {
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
					roomOptions[r.ID] = &pb.Room{Id: r.ID, Name: r.Name, Site: &pb.Site{Id: r.SiteID, Name: r.Site.Name}, Remote: r.Remote()}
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
			result.Events = append(result.Events, eventSnapshot(e, e.Status))
			if result.ArchiveLinks != nil && e.Timed() && (e.Status == published || e.Status == cancelled) &&
				slices.Contains(s.publicArchiveTerms, e.TermID) {
				result.ArchiveLinks.EventIds = append(result.ArchiveLinks.EventIds, e.ID)
			}
		}
	}
	transfers, err := s.store.Transfers(ctx, from, to, loadDrafts, scope)
	if err != nil {
		return nil, err
	}
	for _, e := range transfers {
		if e, visible := visibleEvent(e); visible {
			status := e.Status
			if status == published {
				status = scheduleenum.EventStatus_EVENT_STATUS_TRANSFER
			}
			result.Transfers = append(result.Transfers, eventSnapshot(e, status))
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
	periods, err := s.store.Periods(ctx, from, to)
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

func (s *Service) upcomingMoves(ctx context.Context, actor Actor) ([]*pb.Event, error) {
	if !actor.Student && !actor.Teacher {
		return nil, denied()
	}
	from, _ := date(time.Now().In(s.location).Format(time.DateOnly))
	events, err := s.store.UpcomingMoves(ctx, from, actor.Student && !actor.Teacher, personalCalendar(actor))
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
		if len(event.Audiences) > 0 {
			moves = append(moves, eventSnapshot(event, event.Status))
		}
	}
	return moves, nil
}

func personalCalendar(actor Actor) *storage.PersonalCalendar {
	p := &storage.PersonalCalendar{}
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
	var group string
	if in.GetOmitFilterOptions() {
		group = f.GetGroup()
	} else {
		result.GroupOptions = &rpc.PublicScheduleGroupOptions{}
	}
	if len(s.publicArchiveTerms) == 0 {
		return result, nil
	}
	term, events, err := s.store.PublicArchive(ctx, from, to, s.publicArchiveTerms, group)
	if err != nil {
		return nil, err
	}
	result.AcademicWeek = weekInTerm(from, term)
	subjects := make(map[string]*pb.Subject)
	sites, rooms := make(map[string]*pb.PublicOption), make(map[string]*pb.PublicOption)
	groups := make(map[string]struct{})
	for _, e := range events {
		if onSunday(e) || !e.Timed() {
			continue
		}
		if matchesEvent(e, f) {
			result.Events = append(result.Events, publicEventProto(e))
		}
		if in.GetOmitFilterOptions() {
			continue
		}
		for _, a := range e.Audiences {
			groups[a.Group] = struct{}{}
		}
		if subjects[e.SubjectID] == nil {
			subjects[e.SubjectID] = subjectProto(e.Subject)
		}
		for _, use := range e.RoomUses() {
			r := use.Room
			if r.SiteID != "" && sites[r.SiteID] == nil {
				sites[r.SiteID] = &pb.PublicOption{Id: r.SiteID, Name: r.Site.Name}
			}
			if rooms[r.ID] == nil {
				rooms[r.ID] = &pb.PublicOption{Id: r.ID, Name: r.Name, SiteId: r.SiteID}
			}
		}
	}
	result.Subjects = sortedOptions(subjects)
	result.Sites = sortedOptions(sites)
	result.Rooms = sortedOptions(rooms)
	if result.GroupOptions != nil {
		result.GroupOptions.Groups = slices.Sorted(maps.Keys(groups))
	}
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
		slices.ContainsFunc(e.Audiences, func(a models.Audience) bool { return matchesAudience(a, f) })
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
