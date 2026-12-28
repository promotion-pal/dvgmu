package service

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func IsDepartment(id int32) bool {
	return strings.HasPrefix(mdm.UserEmployeeDepartment_name[id], "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_")
}

func bindSubject(ctx context.Context, tx *storage.Storage, subject string, department int32) error {
	if department == 0 {
		return nil
	}
	bound, err := tx.BindSubject(ctx, subject, department)
	if err != nil {
		return err
	}
	if !bound {
		return invalid("дисциплина закреплена за другой кафедрой")
	}
	return nil
}

func (s *Service) DepartmentRooms(ctx context.Context) ([]*rpc.DepartmentRoom, error) {
	if err := s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	return s.departmentRoomLinks(ctx)
}

func (s *Service) departmentRoomLinks(ctx context.Context) ([]*rpc.DepartmentRoom, error) {
	rows, err := s.store.DepartmentRooms(ctx)
	if err != nil {
		return nil, err
	}
	var out []*rpc.DepartmentRoom
	for _, row := range rows {
		out = append(out, &rpc.DepartmentRoom{DepartmentId: row.DepartmentID, RoomId: row.RoomID})
	}
	return out, nil
}

func (s *Service) SetDepartmentRoom(ctx context.Context, in *rpc.DepartmentRoomSaveRequest) error {
	dep, id := in.Room.GetDepartmentId(), in.Room.GetRoomId()
	if !IsDepartment(dep) || id == "" || id == models.RemoteRoomID {
		return invalid("выберите кафедру и аудиторию")
	}
	return s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		if in.Assigned {
			if err := ensureAssignableRoom(ctx, tx, id); err != nil {
				return err
			}
		}
		saved, err := tx.SetDepartmentRoom(ctx, dep, id, in.Assigned)
		if err == nil && !saved {
			return planConflict("карточка аудитории изменилась, обновите список")
		}
		return err
	})
}

func (s *Service) ReplaceDepartmentRoom(ctx context.Context, in *rpc.DepartmentRoomReplaceRequest) error {
	dep, id := in.GetDepartmentId(), in.GetRoomId()
	if id == "" || id == models.RemoteRoomID || (dep != 0 && !IsDepartment(dep)) {
		return invalid("выберите кафедру и аудиторию")
	}
	return s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		if dep != 0 {
			if err := ensureAssignableRoom(ctx, tx, id); err != nil {
				return err
			}
		}
		saved, err := tx.ReplaceDepartmentRoom(ctx, id, dep, in.ExpectedDepartmentIds)
		if err == nil && !saved {
			return connect.NewError(connect.CodeAborted, errors.New("кафедра помещения изменилась, проверьте текущую привязку"))
		}
		return err
	})
}

func ensureAssignableRoom(ctx context.Context, tx *storage.Storage, id string) error {
	room, err := tx.Room(ctx, id)
	if err != nil {
		return err
	}
	if room.Retired {
		return invalid("помещение выведено из учебного фонда")
	}
	return nil
}

type departmentSchedule struct {
	catalog      catalog
	occupied     map[time.Time][]models.Event
	days         map[time.Time]dayIndex
	rooms        []models.Room
	teachers     []*pb.Instructor
	teacherNames map[string]string
	eventBuffer  []models.Event
}

type dayIndex struct {
	events      []models.Event
	rooms       map[string][]int
	instructors map[string][]int
	groups      map[string][]int
}

func (d *dayIndex) indexEvent(i int, event models.Event) {
	for _, room := range event.RoomUses() {
		d.rooms[room.RoomID] = append(d.rooms[room.RoomID], i)
	}
	for _, instructor := range event.InstructorIDs() {
		d.instructors[instructor] = append(d.instructors[instructor], i)
	}
	for _, audience := range event.Audiences {
		d.groups[audience.Group] = append(d.groups[audience.Group], i)
	}
}

func (s *departmentSchedule) indexResources() {
	s.teacherNames = make(map[string]string, len(s.teachers))
	for _, teacher := range s.teachers {
		s.teacherNames[teacher.Id] = teacher.Name
	}
	s.days = indexDays(s.occupied)
}

func indexDays(occupied map[time.Time][]models.Event) map[time.Time]dayIndex {
	days := make(map[time.Time]dayIndex, len(occupied))
	for date, events := range occupied {
		days[date] = indexDay(events)
	}
	return days
}

func indexDay(events []models.Event) dayIndex {
	d := dayIndex{events: events, rooms: make(map[string][]int), instructors: make(map[string][]int), groups: make(map[string][]int)}
	for i, event := range events {
		d.indexEvent(i, event)
	}
	return d
}

func (d dayIndex) selectEvents(positions []int, events []models.Event) []models.Event {
	if cap(events) < len(positions) {
		events = make([]models.Event, len(positions))
	}
	events = events[:len(positions)]
	for j, i := range positions {
		events[j] = d.events[i]
	}
	return events
}

func (d dayIndex) relatedEvents(event models.Event, buffer []models.Event) []models.Event {
	var indexed [32]int
	positions := indexed[:0]
	for _, a := range event.Audiences {
		positions = append(positions, d.groups[a.Group]...)
	}
	for _, id := range event.InstructorIDs() {
		positions = append(positions, d.instructors[id]...)
	}
	for _, r := range event.RoomUses() {
		positions = append(positions, d.rooms[r.RoomID]...)
	}
	slices.Sort(positions)
	return d.selectEvents(slices.Compact(positions), buffer)
}

func loadDepartment(ctx context.Context, store *storage.Storage, dep int32, events []models.Event, teachers []*pb.Instructor) (departmentSchedule, error) {
	state := departmentSchedule{teachers: teachers}
	dates := map[time.Time]bool{}
	groups := map[string]bool{}
	cycleDays := map[string]bool{}
	for _, event := range events {
		dates[*event.Date] = true
		if event.CycleID != nil {
			cycleDays[event.ID] = true
		}
		for _, a := range event.Audiences {
			groups[a.Group] = true
		}
	}
	days := slices.SortedFunc(maps.Keys(dates), time.Time.Compare)
	rows, err := store.Availability(ctx, days)
	if err != nil {
		return state, err
	}
	state.catalog = catalogFromRows(rows)
	state.rooms, err = store.AssignedRooms(ctx, dep)
	if err != nil {
		return state, err
	}
	var roomIDs []string
	for _, room := range state.rooms {
		state.catalog.rooms[room.ID] = room
		roomIDs = append(roomIDs, room.ID)
	}
	for _, event := range events {
		if event.LectureHallAssigned && !slices.Contains(roomIDs, event.Room.ID) {
			roomIDs = append(roomIDs, event.Room.ID)
		}
	}
	var instructorIDs []string
	for _, t := range teachers {
		instructorIDs = append(instructorIDs, t.Id)
	}
	occupied, err := store.PlannerEvents(ctx, days, slices.Collect(maps.Keys(groups)), instructorIDs, roomIDs)
	if err != nil {
		return state, err
	}
	if len(cycleDays) > 0 {
		occupied = slices.DeleteFunc(occupied, func(e models.Event) bool { return cycleDays[e.ID] })
	}
	state.occupied = eventsByDate(occupied)
	state.indexResources()
	return state, nil
}

func setRoom(e *models.Event, room *models.Room) {
	if e.Type == enums.EventType_EVENT_TYPE_CLINICAL_CYCLE && e.MeetingPoint == e.Room.Site.MeetingPoint {
		e.MeetingPoint = ""
	}
	e.RoomID = nil
	e.Room = models.Room{}
	if room != nil {
		e.RoomID = &room.ID
		e.Room = *room
		if e.Type == enums.EventType_EVENT_TYPE_CLINICAL_CYCLE && e.MeetingPoint == "" {
			e.MeetingPoint = room.Site.MeetingPoint
		}
	}
}

func (s *departmentSchedule) option(events []models.Event, id string, rooms bool, minBreak int32) *rpc.ResourceOption {
	opt := &rpc.ResourceOption{Id: id}
	dates := map[time.Time]bool{}
	blocked := map[time.Time]bool{}
	shared := map[time.Time]bool{}
	var blockers, warnings []string
	for _, e := range events {
		day := *e.Date
		dates[day] = true
		_, assessment := s.assessSelection(e, []string{id}, rooms, minBreak)
		opt.Gaps = append(opt.Gaps, assessment.Gaps...)
		if assessment.Blocker != "" {
			blocked[day] = true
			if !slices.Contains(blockers, assessment.Blocker) {
				blockers = append(blockers, assessment.Blocker)
			}
		} else if assessment.Warning != "" {
			shared[day] = true
			if !rooms {
				warnings = append(warnings, assessment.Warning)
			}
		}
	}
	for day := range blocked {
		delete(shared, day)
	}
	opt.Blocker = strings.Join(blockers, "\n")
	var summary []string
	if rooms {
		if len(shared) > 0 {
			summary = append(summary, fmt.Sprintf("Совмещение в %d из %d дат", len(shared), len(dates)))
		}
	} else {
		if len(shared) > 0 {
			summary = append(summary, fmt.Sprintf("Одновременно занят на другой паре в %d из %d дат", len(shared), len(dates)))
		}
		if len(blocked) > 0 {
			summary = append(summary, fmt.Sprintf("Недоступен в %d из %d дат", len(blocked), len(dates)))
		}
	}
	if len(summary) > 0 {
		opt.Warning = strings.Join(append([]string{strings.Join(summary, " · ")}, warnings...), "\n")
	}
	return opt
}

func (s *departmentSchedule) options(events []models.Event, isRoom bool, minBreak int32) []*rpc.ResourceOption {
	var options []*rpc.ResourceOption
	if isRoom {
		for _, room := range s.rooms {
			options = append(options, s.option(events, room.ID, true, minBreak))
		}
	} else {
		for _, teacher := range s.teachers {
			options = append(options, s.option(events, teacher.Id, false, minBreak))
		}
	}
	return options
}

func validBoard(in *rpc.DepartmentBoardFetchRequest) bool {
	return in.GetSemester() >= 0 && in.GetSemester() <= 2 && IsDepartment(in.GetDepartmentId()) && slices.Contains([]int32{5, 10, 15, 20}, in.GetMinBreak())
}

func departmentEventsOnDates(events []models.Event, dates []string) ([]models.Event, error) {
	if len(dates) == 0 {
		return events, nil
	}
	if len(dates) > len(events) {
		return nil, invalid("даты повторяются или не относятся к занятию")
	}
	wanted := make(map[string]bool, len(dates))
	for _, day := range dates {
		if _, err := date(day); err != nil {
			return nil, err
		}
		if _, exists := wanted[day]; exists {
			return nil, invalid("даты занятия повторяются")
		}
		wanted[day] = false
	}
	var selected []models.Event
	for _, event := range events {
		if event.Date == nil {
			continue
		}
		day := event.Date.Format(time.DateOnly)
		if _, ok := wanted[day]; ok {
			selected = append(selected, event)
			wanted[day] = true
		}
	}
	for _, found := range wanted {
		if !found {
			return nil, invalid("выберите даты этого занятия")
		}
	}
	return selected, nil
}

func (s *Service) DepartmentBoard(ctx context.Context, in *rpc.DepartmentBoardFetchRequest, teachers []*pb.Instructor) (*rpc.DepartmentBoardFetchResponse, error) {
	if !validBoard(in) {
		return nil, invalid("выберите кафедру и минимальный перерыв")
	}
	if in.GetLessonId() != "" && (in.TermId == "" || !validID(in.GetLessonId())) {
		return nil, invalid("выберите семестр и занятие кафедры")
	}
	if len(in.SelectedDates) > 0 && (in.LessonId == "" || in.TermsOnly || in.MakeupsOnly) {
		return nil, invalid("для выбора дат укажите занятие кафедры")
	}
	out := &rpc.DepartmentBoardFetchResponse{Instructors: teachers}
	var err error
	out.Terms, err = s.Terms(ctx, "")
	for _, term := range out.Terms {
		if term.Id == in.TermId {
			out.AcademicYear = term.AcademicYear
			break
		}
	}
	if err != nil || in.GetTermsOnly() || in.TermId == "" {
		return out, err
	}
	if err = s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	if in.Semester != 0 && out.AcademicYear == 0 {
		return nil, invalid("выберите учебный год для фильтра по семестру")
	}
	if in.MakeupsOnly {
		return s.makeupBoard(ctx, in, out)
	}
	events, err := s.store.DepartmentEvents(ctx, in.DepartmentId, in.TermId, in.GetLessonId(), in.Semester)
	if err != nil {
		return nil, err
	}
	events, err = departmentEventsOnDates(events, in.SelectedDates)
	if err != nil {
		return nil, err
	}
	events = slices.DeleteFunc(events, func(e models.Event) bool {
		if e.Timed() {
			return false
		}
		out.Lessons = append(out.Lessons, &rpc.DepartmentLesson{Events: []*pb.Event{eventSnapshot(e, e.Status)}})
		return true
	})
	state, err := loadDepartment(ctx, s.store, in.DepartmentId, events, teachers)
	if err != nil {
		return nil, err
	}
	names := state.teacherNames
	snapshotForBoard := func(e models.Event) *pb.Event {
		snapshot := eventSnapshot(e, e.Status)
		resources := e
		resources.Audiences = nil
		state.eventBuffer = state.days[*e.Date].relatedEvents(resources, state.eventBuffer)
		snapshot.AssignmentWarnings = resourceWarnings(e, state.eventBuffer)
		snapshot.AssignedInstructors = slices.DeleteFunc(snapshot.AssignedInstructors, func(t *pb.Instructor) bool {
			_, own := names[t.Id]
			return !own
		})
		snapshot.Details.InstructorId = ""
		if len(snapshot.AssignedInstructors) > 0 {
			snapshot.Details.InstructorId = snapshot.AssignedInstructors[0].Id
		}
		var labels []string
		for _, instructor := range snapshot.AssignedInstructors {
			instructor.Name = names[instructor.Id]
			if instructor.Name != "" {
				labels = append(labels, instructor.Name)
			}
		}
		snapshot.InstructorName = strings.Join(labels, ", ")
		if e.LectureHallAssigned {
			return snapshot
		}
		snapshot.RoomAllocations = slices.DeleteFunc(snapshot.RoomAllocations, func(a *pb.RoomAllocation) bool {
			_, own := state.catalog.rooms[a.Room.Id]
			return !own
		})
		if _, own := state.catalog.rooms[snapshot.Details.RoomId]; !own && !e.Room.Remote() {
			snapshot.Room = nil
			snapshot.Details.RoomId = ""
			if len(snapshot.RoomAllocations) > 0 {
				snapshot.Room = snapshot.RoomAllocations[0].Room
				snapshot.Details.RoomId = snapshot.Room.Id
			}
		}
		return snapshot
	}
	draftDates := map[time.Time]bool{}
	for _, e := range events {
		if e.Status == published {
			out.PublishedEvents = append(out.PublishedEvents, snapshotForBoard(e))
		} else {
			draftDates[*e.Date] = true
		}
	}
	roomIDs, teacherIDs := map[string]bool{}, map[string]bool{}
	for _, r := range state.rooms {
		out.Rooms = append(out.Rooms, roomProto(r))
		roomIDs[r.ID] = true
	}
	for _, e := range events {
		if e.LectureHallAssigned {
			roomIDs[e.Room.ID] = true
		}
	}
	for _, t := range teachers {
		teacherIDs[t.Id] = true
	}
	series := map[string][]models.Event{}
	groups := map[string]bool{}
	for _, e := range events {
		if e.Status != draft {
			continue
		}
		key := e.ID
		if e.SeriesID != nil {
			key = *e.SeriesID
		}
		series[key] = append(series[key], e)
		for _, a := range e.Audiences {
			groups[a.Group] = true
		}
	}
	for _, key := range slices.Sorted(maps.Keys(series)) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		members := series[key]
		lesson := &rpc.DepartmentLesson{Instructors: state.options(members, false, in.MinBreak)}
		if !slices.ContainsFunc(members, func(e models.Event) bool { return e.LectureHallAssigned }) {
			lesson.Rooms = state.options(members, true, in.MinBreak)
		}
		for _, e := range members {
			snapshot := snapshotForBoard(e)
			for _, msg := range snapshot.AssignmentWarnings {
				if !slices.Contains(lesson.Warnings, msg) {
					lesson.Warnings = append(lesson.Warnings, msg)
				}
			}
			lesson.Events = append(lesson.Events, snapshot)
		}
		out.Lessons = append(out.Lessons, lesson)
	}
	if in.GetOmitOccupied() {
		return out, nil
	}
	for _, d := range slices.SortedFunc(maps.Keys(draftDates), time.Time.Compare) {
		for _, e := range state.occupied[d] {
			interval := &rpc.BusyInterval{Date: d.Format(time.DateOnly), Start: *e.StartMinute, Duration: e.DurationMinutes, Title: "Занято"}
			if e.IsMakeup() && e.DepartmentID == in.DepartmentId {
				interval.Title = e.Title()
			} else if e.CycleID == nil && e.DepartmentID == in.DepartmentId && e.Subject.DepartmentID == in.DepartmentId {
				interval.Title = e.Subject.Name
				interval.EventId = e.ID
			}
			for _, id := range e.InstructorIDs() {
				if teacherIDs[id] {
					interval.InstructorIds = append(interval.InstructorIds, id)
				}
			}
			for _, r := range e.RoomUses() {
				if roomIDs[r.RoomID] {
					interval.RoomIds = append(interval.RoomIds, r.RoomID)
				}
			}
			if len(interval.InstructorIds) > 0 {
				interval.InstructorId = interval.InstructorIds[0]
			}
			if len(interval.RoomIds) > 0 {
				interval.RoomId = interval.RoomIds[0]
			}
			for _, a := range e.Audiences {
				if groups[a.Group] {
					interval.Audiences = append(interval.Audiences, &pb.Audience{Group: a.Group, Subgroup: a.Subgroup})
				}
			}
			if interval.InstructorId != "" || interval.RoomId != "" || len(interval.Audiences) > 0 {
				out.Occupied = append(out.Occupied, interval)
			}
		}
		for _, b := range state.catalog.bookings[d] {
			if roomIDs[b.RoomID] {
				out.Occupied = append(out.Occupied, &rpc.BusyInterval{Date: d.Format(time.DateOnly), Start: b.StartMinute, Duration: b.DurationMinutes, RoomId: b.RoomID, Title: "Бронь"})
			}
		}
	}
	return out, nil
}

func recommended(options []*rpc.ResourceOption, assigned string, visible map[string]bool) string {
	var best string
	var minIdle int32
	for _, o := range options {
		if o.Blocker != "" || o.Warning != "" {
			continue
		}
		var score int32 = -1
		for _, g := range o.Gaps {
			if visible[g.Date] {
				score = max(score, g.GetBefore()+g.GetAfter())
			}
		}
		if score >= 0 && (best == "" || score < minIdle || score == minIdle && o.Id == assigned) {
			best, minIdle = o.Id, score
		}
	}
	return best
}

func (s *Service) AssignDepartment(ctx context.Context, in *rpc.DepartmentAssignRequest, teachers []*pb.Instructor) (*rpc.DepartmentAssignResponse, error) {
	if !validBoard(in.Board) || len(in.Members) == 0 || len(in.Members) > 370 || in.Resource == nil {
		return nil, invalid("выберите пару и ресурс")
	}
	var ids []string
	var isRoom bool
	switch r := in.Resource.(type) {
	case *rpc.DepartmentAssignRequest_RoomId:
		isRoom = true
		if r.RoomId != "" {
			ids = []string{r.RoomId}
		}
	case *rpc.DepartmentAssignRequest_InstructorId:
		if r.InstructorId != "" {
			ids = []string{r.InstructorId}
		}
	case *rpc.DepartmentAssignRequest_Rooms:
		isRoom = true
		ids = r.Rooms.GetIds()
	case *rpc.DepartmentAssignRequest_Instructors:
		ids = r.Instructors.GetIds()
	}
	if !isRoom && len(ids) > 1 {
		return nil, invalid("на пару можно назначить только одного преподавателя")
	}
	ids = slices.Sorted(slices.Values(ids))
	if slices.Contains(ids, "") || len(slices.Compact(slices.Clone(ids))) != len(ids) || in.Suggested && len(ids) != 1 {
		return nil, invalid("проверьте выбранные ресурсы")
	}
	result := &rpc.DepartmentAssignResponse{}
	run := s.store.WriteWithRooms
	if in.Preview {
		run = s.store.ReadWithRooms
	}
	err := run(ctx, func(tx *storage.Storage) error {
		first, err := eventByID(ctx, tx, in.Members[0].GetId())
		if err != nil {
			return err
		}
		if first.DepartmentID != in.Board.DepartmentId || first.Subject.DepartmentID != in.Board.DepartmentId || first.TermID != in.Board.TermId {
			return denied()
		}
		if first.CycleID != nil {
			return invalid("назначьте ресурсы во вкладке циклов")
		}
		if first.Status != draft {
			return planConflict("пара уже опубликована")
		}
		members := []models.Event{first}
		if first.SeriesID != nil {
			members, err = tx.Series(ctx, *first.SeriesID)
			if err != nil {
				return err
			}
			if slices.ContainsFunc(members, func(e models.Event) bool {
				return e.DepartmentID != first.DepartmentID || e.Subject.DepartmentID != first.DepartmentID || e.TermID != first.TermID
			}) {
				return denied()
			}
		}
		if len(in.Board.SelectedDates) > 0 {
			if in.Board.TermsOnly || in.Board.MakeupsOnly {
				return invalid("для выбора дат укажите занятие кафедры")
			}
			if lesson := in.Board.LessonId; lesson != "" && !slices.ContainsFunc(members, func(e models.Event) bool {
				return e.ID == lesson || e.SeriesID != nil && *e.SeriesID == lesson
			}) {
				return invalid("выберите даты этого занятия")
			}
			members, err = departmentEventsOnDates(members, in.Board.SelectedDates)
			if err != nil {
				return err
			}
		}
		if slices.ContainsFunc(members, func(e models.Event) bool { return !e.Timed() }) {
			return planConflict("сначала укажите дату и время занятия в календаре отдела")
		}
		if !sameMembers(members, in.Members) {
			return planConflict("назначения изменились, обновите шахматку")
		}
		if isRoom && slices.ContainsFunc(members, func(e models.Event) bool { return e.LectureHallAssigned }) {
			return planConflict(lockedLectureHall)
		}
		switch in.Resource.(type) {
		case *rpc.DepartmentAssignRequest_RoomId, *rpc.DepartmentAssignRequest_InstructorId:
			if slices.ContainsFunc(members, func(e models.Event) bool { return len(selectedIDs(e, isRoom)) > 1 }) {
				return planConflict("для изменения нескольких назначений передайте полный набор ресурсов")
			}
		}
		state, err := loadDepartment(ctx, tx, first.DepartmentID, members, teachers)
		if err != nil {
			return err
		}
		for _, id := range ids {
			if isRoom {
				if _, ok := state.catalog.rooms[id]; !ok {
					return invalid("выберите аудиторию этой кафедры")
				}
			} else if _, ok := state.teacherNames[id]; !ok {
				return invalid("выберите преподавателя этой кафедры")
			}
		}
		if in.Suggested {
			term, err := tx.Term(ctx, first.TermID)
			if err != nil {
				return err
			}
			visible := map[string]bool{}
			for _, e := range members {
				day := e.Date.Format(time.DateOnly)
				visible[day] = (in.VisibleDate == "" || in.VisibleDate == day) && matchesRecurrence(*e.Date, term.DateFrom, in.VisibleWeeks)
			}
			assigned := first.InstructorID
			if isRoom {
				assigned = first.Room.ID
			}
			if recommended(state.options(members, isRoom, in.Board.MinBreak), assigned, visible) != ids[0] {
				return planConflict("автовыбор изменился, проверьте новое предложение")
			}
		}
		var changed []models.Event
		for i, event := range members {
			next, assessment := state.assessSelection(event, ids, isRoom, in.Board.MinBreak)
			if assessment.Blocker != "" {
				result.Blocker = assessment.Blocker
				if in.Preview {
					return nil
				}
				return planConflict(result.Blocker)
			}
			if assessment.Warning != "" {
				for _, msg := range strings.Split(assessment.Warning, "\n") {
					if !slices.Contains(result.Warnings, msg) {
						result.Warnings = append(result.Warnings, msg)
					}
				}
			}
			if isRoom && len(next.Allocations) > 0 {
				result.Allocations = append(result.Allocations, &rpc.DepartmentAllocation{Date: event.Date.Format(time.DateOnly), Rooms: roomAllocationsProto(next.Allocations, roomProto)})
			}
			if !slices.Equal(event.InstructorIDs(), next.InstructorIDs()) || assignedRoomsChanged(event, next) ||
				!maps.EqualFunc(event.SharedResources, next.SharedResources, slices.Equal[[]string]) {
				changed = append(changed, next)
			}
			members[i] = next
		}
		result.Confirmation = selectionConfirmation(members, result.Warnings)
		if in.Preview {
			return nil
		}
		if result.Confirmation != "" && result.Confirmation != in.Confirmation {
			return planConflict("проверьте и подтвердите предупреждение о совместном назначении")
		}
		if len(changed) == 0 {
			return nil
		}
		return tx.AssignDepartmentResources(ctx, changed, isRoom)
	})
	return result, err
}
