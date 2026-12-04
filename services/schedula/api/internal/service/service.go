package service

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

const (
	draft     = scheduleenum.EventStatus_EVENT_STATUS_DRAFT
	published = scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED
	cancelled = scheduleenum.EventStatus_EVENT_STATUS_CANCELLED
)

type Actor struct {
	AssignmentDepartments []int32
	ID                    string
	Name                  string
	Groups                []string
	Departments           []int32
	ReviewFaculties       []int32
	Student               bool
	Teacher               bool
	CanEdit               bool
	CanFindSlots          bool
	CanPublish            bool
	CanReviewChanges      bool
	CanReviewTransfers    bool
	CanEditCatalog        bool
	CanReadRoomDirectory  bool
	CanViewReports        bool
	CanViewFeedback       bool
	ChangeReviewOnly      bool
}

func (a Actor) CanSeeDrafts() bool { return a.CanEdit || a.CanPublish || a.CanViewReports }

func (a Actor) CanReadCatalog() bool {
	return a.CanSeeDrafts() || a.CanFindSlots || a.CanReviewChanges || a.CanEditCatalog
}

func (a Actor) personalOnly() bool {
	return (a.Student || a.Teacher) && !a.CanReadCatalog()
}

func (a Actor) CanRequestChange() bool {
	return a.CanReviewChanges || a.Teacher
}

func (a Actor) CanOpenChangeQueue() bool {
	return a.CanRequestChange() || a.CanReviewTransfers
}

type Service struct {
	publicArchiveTerms []string
	store              *storage.Storage
	location           *time.Location
	groups             GroupsFetch
}

func New(store *storage.Storage, location *time.Location, groups GroupsFetch, publicArchiveTerms ...string) *Service {
	return &Service{store: store, location: location, groups: groups, publicArchiveTerms: publicArchiveTerms}
}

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

func (s *Service) PublicSchedule(ctx context.Context, f *pb.ScheduleFilter) (*rpc.PublicScheduleFetchResponse, error) {
	if f.GetInstructorId() != "" || f.GetSubgroup() != "" || len(f.GetAudiences()) > 0 {
		return nil, invalid("фильтр доступен в личном кабинете")
	}
	from, to, err := scheduleRange(f, time.Now().In(s.location))
	if err != nil {
		return nil, err
	}
	result := &rpc.PublicScheduleFetchResponse{
		DateFrom: from.Format(time.DateOnly), DateTo: to.Format(time.DateOnly),
		GroupOptions: &rpc.PublicScheduleGroupOptions{},
	}
	if len(s.publicArchiveTerms) == 0 {
		return result, nil
	}
	term, events, err := s.store.PublicArchive(ctx, from, to, s.publicArchiveTerms)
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
		if matchesEvent(e, f) {
			result.Events = append(result.Events, publicEventProto(e))
		}
	}
	result.Subjects = sortedOptions(subjects)
	result.Sites = sortedOptions(sites)
	result.Rooms = sortedOptions(rooms)
	result.GroupOptions.Groups = slices.Sorted(maps.Keys(groups))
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

func (s *Service) Save(ctx context.Context, in *rpc.EventSaveRequest, actor Actor) (result []*pb.Event, err error) {
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		c, err := loadCatalog(ctx, tx, false)
		if err != nil {
			return err
		}
		e, err := c.event(in.Details)
		if err != nil {
			return err
		}
		if e.Type == scheduleenum.EventType_EVENT_TYPE_LECTURE {
			e.AttendanceOverride = new(e.ExpectedAttendance)
		}
		e.Status = draft
		e.UpdatedAt = time.Now()
		if in.Id == "" {
			e.ID, e.AuthorID, e.CreatedAt, e.Revision = newID(), actor.ID, e.UpdatedAt, 1
			events, err := expand(e, in.Series, c.terms[e.TermID])
			if err != nil {
				return err
			}
			if err := validateDraftDates(ctx, tx, events); err != nil {
				return err
			}
			if err := tx.InsertEvents(ctx, events); err != nil {
				return err
			}
			for _, item := range events {
				result = append(result, eventProto(item, c))
			}
			return nil
		}
		if in.Series != nil {
			return invalid("серия задаётся при создании черновиков")
		}
		current, err := eventByID(ctx, tx, in.Id)
		if err != nil {
			return err
		}
		if err := requireRevision(current, in.Revision, draft); err != nil {
			return err
		}
		if current.DepartmentID != 0 {
			if current.Timed() || e.SubjectID != current.SubjectID || e.TermID != current.TermID || e.RoomID != nil || e.InstructorID != "" {
				return invalid("изменяйте назначения этой пары в шахматке кафедры")
			}
			e.DepartmentID, e.Recurrence = current.DepartmentID, current.Recurrence
		}
		e.ID, e.AuthorID, e.CreatedAt, e.SeriesID = current.ID, current.AuthorID, current.CreatedAt, current.SeriesID
		if e.Type == current.Type && e.ExpectedAttendance == current.ExpectedAttendance {
			e.AttendanceOverride = current.AttendanceOverride
		}
		e.Revision = current.Revision + 1
		workloads, err := tx.WorkloadsForEvent(ctx, e.ID)
		if err != nil {
			return err
		}
		if len(workloads) > 0 {
			if e.DurationMinutes != current.DurationMinutes || !slices.Equal(e.Equipment, current.Equipment) {
				return invalid("длительность и оборудование размещённого занятия заданы в реестре нагрузки")
			}
			if e.InstructorID != current.InstructorID && slices.ContainsFunc(workloads, func(w models.WorkloadItem) bool { return w.InstructorID != "" }) {
				return invalid("преподаватель размещённого занятия задан в прежней нагрузке")
			}
			if e.TermID != current.TermID || e.SubjectID != current.SubjectID || e.Type != current.Type || !slices.Equal(e.Audiences, current.Audiences) {
				return invalid("состав и дисциплина размещённого занятия заданы в реестре нагрузки")
			}
			if !e.Timed() || e.RoomID == nil || !withinWorkloadPeriods(*e.Date, workloads) {
				return invalid("выберите время и аудиторию в периоде нагрузки")
			}
			issues, err := check(ctx, tx, e, withDraftSlots)
			if err != nil {
				return err
			}
			for _, issue := range issues {
				if issue.Type != scheduleenum.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING {
					return connect.NewError(connect.CodeFailedPrecondition, errors.New(issue.Message))
				}
			}
		}
		if err := validateDraftDates(ctx, tx, []models.Event{e}); err != nil {
			return err
		}
		if err := tx.UpdateEvent(ctx, &e); err != nil {
			return err
		}
		result = []*pb.Event{eventProto(e, c)}
		return nil
	})
	return result, err
}

func validateDraftDates(ctx context.Context, tx *storage.Storage, events []models.Event) error {
	for _, event := range events {
		if reason := event.Room.Unavailable(event.Date); reason != "" {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New(reason))
		}
	}
	return rejectUnavailableDates(ctx, tx, events)
}

// Check the expanded dates before writing any member of a draft series.
func rejectUnavailableDates(ctx context.Context, tx *storage.Storage, events []models.Event) error {
	var dates []time.Time
	for _, event := range events {
		if onSunday(event) {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New(sundayMessage))
		}
		if event.Date != nil {
			dates = append(dates, *event.Date)
		}
	}
	if len(dates) == 0 {
		return nil
	}
	day, err := tx.FirstHoliday(ctx, dates)
	if err != nil || day == nil {
		return err
	}
	return connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("%s — праздничный день: %s", day.Date.Format(time.DateOnly), day.Name))
}

func (s *Service) Check(ctx context.Context, id string) ([]*pb.Issue, error) {
	if err := s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	event, err := eventByID(ctx, s.store, id)
	if err != nil {
		return nil, err
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	return check(ctx, s.store, attendance(event, groups), withDraftSlots)
}

func (s *Service) Publish(ctx context.Context, in *rpc.EventPublishRequest) (*rpc.EventPublishResponse, error) {
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	result := &rpc.EventPublishResponse{}
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		e, err := eventByID(ctx, tx, in.Id)
		if err != nil {
			return err
		}
		if err := requireRevision(e, in.Revision, draft); err != nil {
			return err
		}
		events := []models.Event{e}
		if in.Series && e.SeriesID != nil {
			events, err = tx.Series(ctx, *e.SeriesID)
			if err != nil {
				return err
			}
		}
		var dates []time.Time
		for _, event := range events {
			if event.Date != nil {
				dates = append(dates, *event.Date)
			}
		}
		dates = slices.Compact(dates)
		rows, err := tx.Availability(ctx, dates)
		if err != nil {
			return err
		}
		c := catalogFromRows(rows)
		occupied, err := tx.OccupiedEvents(ctx, dates, true)
		if err != nil {
			return err
		}
		days := eventsByDate(occupied)
		for _, event := range events {
			var scheduled []models.Event
			if event.Date != nil {
				scheduled = days[*event.Date]
			}
			issues := c.check(attendance(event, groups), scheduled)
			result.Issues = append(result.Issues, issues...)
		}
		if hasBlockingIssue(result.Issues) {
			return nil
		}
		ids := make([]string, 0, len(events))
		for _, event := range events {
			ids = append(ids, event.ID)
		}
		if err := tx.PublishEvents(ctx, ids); err != nil {
			return err
		}
		for _, event := range events {
			event.Status = published
			event.Revision++
			result.Events = append(result.Events, eventProto(event, c))
		}
		return nil
	})
	return result, err
}

type slotScope int

const (
	publishedSlots slotScope = iota
	withDraftSlots
	departmentMoveSlots
)

func requestSlotScope(department int32) slotScope {
	if department != 0 {
		return departmentMoveSlots
	}
	return publishedSlots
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
	events, err := store.OccupiedEvents(ctx, dates, scope != publishedSlots)
	if err != nil {
		return nil, err
	}
	return catalogFromRows(rows).checkSlot(e, events, scope == departmentMoveSlots), nil
}

func (s *Service) Slots(ctx context.Context, in *rpc.SlotsFetchRequest, canEdit bool) (*rpc.SlotsFetchResponse, error) {
	if err := s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	if in.ExcludeEventId != "" && !canEdit {
		return nil, denied()
	}
	from, to, err := dateRange(in.DateFrom, in.DateTo, 31)
	if err != nil {
		return nil, err
	}
	c, err := loadCatalog(ctx, s.store, false)
	if err != nil {
		return nil, err
	}
	details, err := c.event(in.Details)
	if err != nil {
		return nil, err
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	details = attendance(details, groups)
	term := c.terms[details.TermID]
	if from.Before(term.DateFrom) || to.After(term.DateTo) || details.DurationMinutes <= 0 || details.ExpectedAttendance <= 0 {
		return nil, invalid("укажите длительность, число участников и период в пределах семестра")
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
	events, err := s.store.OccupiedEvents(ctx, dates, canEdit)
	if err != nil {
		return nil, err
	}
	rows.Rooms = c.Rooms
	return catalogFromRows(rows).availableSlots(details, original, from, to, eventsByDate(events)), nil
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

func (c catalog) availableSlots(details, original models.Event, from, to time.Time, days map[time.Time][]models.Event) *rpc.SlotsFetchResponse {
	rooms := slices.DeleteFunc(slices.Clone(c.Rooms), func(room models.Room) bool { return room.Remote() && !original.Room.Remote() })
	if details.RoomID != nil {
		rooms = []models.Room{details.Room}
	} else if i := slices.IndexFunc(rooms, func(room models.Room) bool { return room.ID == original.Room.ID }); i > 0 {
		preferred := rooms[i]
		copy(rooms[1:i+1], rooms[:i])
		rooms[0] = preferred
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
	result := &rpc.SlotsFetchResponse{}
	blockers := make(map[scheduleenum.IssueType]bool)
	for day := from; !day.After(to); day = day.AddDate(0, 0, 1) {
		if day.Weekday() == time.Sunday {
			kind := scheduleenum.IssueType_ISSUE_TYPE_TIME
			if !blockers[kind] {
				blockers[kind] = true
				result.Issues = append(result.Issues, &pb.Issue{Type: kind, Message: sundayMessage})
			}
			continue
		}
		dailyStarts := starts
		preferredDay := preferredDate != nil && day.Equal(*preferredDate)
		if preferredDay {
			dailyStarts = preferredStarts
		}
		for _, start := range dailyStarts {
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
				issues := c.check(details, days[day])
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

func academicStarts(duration int32) []int32 {
	var starts []int32
	for start := int32(8*60 + 30); start+duration <= 22*60+15; start += 60 {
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

func eventByID(ctx context.Context, store *storage.Storage, id string) (models.Event, error) {
	if !validID(id) {
		return models.Event{}, invalid("некорректный идентификатор занятия")
	}
	event, err := store.Event(ctx, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return event, connect.NewError(connect.CodeNotFound, errors.New("занятие не найдено"))
	}
	return event, err
}

func requireRevision(event models.Event, revision int32, status scheduleenum.EventStatus) error {
	if event.Revision != revision || event.Status != status {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("занятие изменилось, обновите расписание"))
	}
	return nil
}

func denied() error {
	return connect.NewError(connect.CodePermissionDenied, errors.New("недостаточно прав"))
}

func newID() string {
	return rand.Text()
}

func validID(id string) bool {
	return len(id) == 26 && strings.IndexFunc(id, func(c rune) bool {
		return !(c >= 'A' && c <= 'Z' || c >= '2' && c <= '7')
	}) == -1
}
