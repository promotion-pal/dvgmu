package service

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func cycleResourcesProto(r models.CycleResources) *rpc.CycleResources {
	out := &rpc.CycleResources{InstructorId: r.InstructorID, RoomIds: r.RoomIDs}
	for _, id := range slices.Sorted(maps.Keys(r.Overrides)) {
		v := r.Overrides[id]
		override := &rpc.CycleResourceOverride{EventId: id, InstructorId: v.InstructorID}
		if v.RoomIDs != nil {
			override.Rooms = &rpc.ResourceSelection{Ids: *v.RoomIDs}
		}
		out.Overrides = append(out.Overrides, override)
	}
	return out
}

func readCycleResources(in *rpc.CycleResources, events []models.Event) (models.CycleResources, error) {
	out := models.CycleResources{InstructorID: in.GetInstructorId(), RoomIDs: in.GetRoomIds(), Overrides: make(map[string]models.CycleResourceOverride)}
	if in == nil || !validCycleRooms(out.RoomIDs) || len(in.Overrides) > len(events) {
		return out, invalid("проверьте ресурсы цикла")
	}
	for _, v := range in.Overrides {
		id := v.GetEventId()
		if _, exists := out.Overrides[id]; exists || !slices.ContainsFunc(events, func(e models.Event) bool { return e.ID == id }) {
			return out, invalid("проверьте дни цикла")
		}
		override := models.CycleResourceOverride{InstructorID: v.InstructorId}
		if v.Rooms != nil {
			if !validCycleRooms(v.Rooms.Ids) {
				return out, invalid("проверьте выбранные аудитории")
			}
			rooms := append([]string{}, v.Rooms.Ids...)
			override.RoomIDs = &rooms
		}
		out.Overrides[id] = override
	}
	return out, nil
}

func validCycleRooms(ids []string) bool {
	return len(ids) <= 20 && !slices.Contains(ids, "") && len(ids) == len(slices.Compact(slices.Sorted(slices.Values(ids))))
}

func (s *Service) cycleOptions(ctx context.Context, department int32, events []models.Event, teachers []*pb.Instructor, days map[string]*rpc.CycleDay, out *rpc.CyclesFetchResponse) error {
	return s.store.ReadWithRooms(ctx, func(tx *storage.Storage) error {
		state, err := loadDepartment(ctx, tx, department, events, teachers)
		if err != nil {
			return err
		}
		state.removeCycleDays(events)
		out.Instructors = teachers
		for _, room := range state.rooms {
			out.Rooms = append(out.Rooms, roomProto(room))
		}
		for _, event := range events {
			day := days[event.ID]
			for _, teacher := range teachers {
				day.Instructors = append(day.Instructors, state.cycleInstructorOption(event, teacher.Id))
			}
			for _, room := range state.rooms {
				_, option := state.assessCycleRooms(event, []string{room.ID}, nil)
				option.Id = room.ID
				day.Rooms = append(day.Rooms, option)
			}
			day.Event.AssignmentWarnings = resourceWarnings(event, state.occupied[*event.Date])
		}
		return nil
	})
}

func (s *departmentSchedule) removeCycleDays(events []models.Event) {
	selected := make(map[string]bool, len(events))
	for _, event := range events {
		selected[event.ID] = true
	}
	for date, occupied := range s.occupied {
		s.occupied[date] = slices.DeleteFunc(occupied, func(e models.Event) bool { return selected[e.ID] })
	}
	s.indexResources()
}

func (s *departmentSchedule) cycleInstructorOption(event models.Event, instructor string) *rpc.ResourceOption {
	_, option := s.assessSelection(event, []string{instructor}, false, groupBreak)
	option.Id = instructor
	return option
}

func cycleKey(e models.Event) string {
	if e.CycleID != nil {
		return *e.CycleID
	}
	if curriculum.IsCycle(e.Type) {
		if e.SeriesID != nil {
			return *e.SeriesID
		}
		return e.ID
	}
	return ""
}

func isCycleEvent(e models.Event) bool {
	return e.CycleID != nil || curriculum.IsCycle(e.Type)
}

func instructorOtherOnDay(event, other models.Event, instructor string) bool {
	return (event.ID == "" || other.ID != event.ID) && other.Status != cancelled && other.HasInstructor(instructor) &&
		other.Timed() && other.Date.Equal(*event.Date)
}

func instructorLimit(event models.Event, instructor string, occupied []models.Event) string {
	cycle := cycleKey(event)
	isCycle := isCycleEvent(event)
	var secondCycle string
	for i, other := range occupied {
		if !instructorOtherOnDay(event, other, instructor) {
			continue
		}
		key := cycleKey(other)
		if isCycle != isCycleEvent(other) {
			return "Преподаватель не может вести цикл и пару в один день"
		}
		if isCycle {
			if key != "" && (key == cycle || key == secondCycle) {
				continue
			}
			if secondCycle != "" {
				return "Преподаватель не может вести более двух циклов в один день"
			}
			secondCycle = key
			continue
		}
		if !eventsOverlap(event, other) {
			continue
		}
		if slices.ContainsFunc(occupied[:i], func(first models.Event) bool {
			return (first.ID == "" || first.ID != other.ID) && instructorOtherOnDay(event, first, instructor) &&
				eventsOverlap(event, first) && eventsOverlap(first, other)
		}) {
			return "Преподаватель не может вести более двух пар одновременно"
		}
	}
	return ""
}

func eventsOverlap(first, second models.Event) bool {
	return intersects(*first.StartMinute, first.EndMinute(), *second.StartMinute, second.EndMinute())
}

type cycleAssignment struct {
	cycle  models.Cycle
	events []models.Event
}

func (s *Service) AssignCycles(ctx context.Context, in *rpc.CycleAssignRequest, actor Actor, teachers []*pb.Instructor) (*rpc.CycleAssignResponse, error) {
	if !slices.Contains(actor.CycleDepartments(), in.GetDepartmentId()) {
		return nil, denied()
	}
	if len(in.Assignments) == 0 || len(in.Assignments) > 50 {
		return nil, invalid("выберите от 1 до 50 циклов")
	}
	if !in.Preview && (in.AssessResources || in.InstructorOptionsForEvent != nil || in.RoomOptionsForEvent != nil) {
		return nil, invalid("проверка ресурсов доступна только в предпросмотре")
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	out := &rpc.CycleAssignResponse{}
	run := s.store.WriteWithRooms
	if in.Preview {
		run = s.store.ReadWithRooms
	}
	err = run(ctx, func(tx *storage.Storage) error {
		seen := make(map[string]bool)
		var cycles []cycleAssignment
		var events []models.Event
		for _, assignment := range in.Assignments {
			id := assignment.GetCycle().GetId()
			if seen[id] {
				return invalid("цикл указан несколько раз")
			}
			seen[id] = true
			cycle, err := cycleByRef(ctx, tx, assignment.GetCycle())
			if err != nil {
				return err
			}
			days, err := tx.CycleEvents(ctx, []string{cycle.ID})
			if err != nil {
				return err
			}
			if len(days) == 0 || slices.ContainsFunc(days, func(e models.Event) bool {
				return e.DepartmentID != in.DepartmentId || e.Subject.DepartmentID != in.DepartmentId || !e.Timed()
			}) {
				return denied()
			}
			resources, err := readCycleResources(assignment.GetResources(), days)
			if err != nil {
				return err
			}
			if err := refreshCycleAttendance(ctx, tx, days, groups); err != nil {
				return err
			}
			cycle.Resources = resources
			cycles = append(cycles, cycleAssignment{cycle: cycle, events: days})
			events = append(events, days...)
		}
		if len(cycles) > 1 && !cyclesShareDate(cycles) {
			return invalid("у выбранных циклов нет общей учебной даты")
		}
		state, err := loadDepartment(ctx, tx, in.DepartmentId, events, teachers)
		if err != nil {
			return err
		}
		state.removeCycleDays(events)
		reservations := cycleRoomReservations(cycles)
		var assessed []models.Event
		if in.AssessResources {
			out.Days = make(map[string]*rpc.CycleResourceAssessment, len(events))
			for _, e := range events {
				out.Days[e.ID] = &rpc.CycleResourceAssessment{ExpectedAttendance: e.ExpectedAttendance}
			}
			if in.RoomOptionsForEvent != nil {
				state.cycleRoomChoices(cycles, *in.RoomOptionsForEvent, out.Days)
			}
		}
		hasProblems := false
		addWarning := func(warning string) {
			if !slices.Contains(out.Warnings, warning) {
				out.Warnings = append(out.Warnings, warning)
			}
		}
		for i := range cycles {
			cycle := &cycles[i]
			teacherProblem, roomProblem := state.cycleDefaultProblems(cycle.cycle.Resources)
			if !in.AssessResources {
				if teacherProblem != "" {
					return invalid(teacherProblem)
				}
				if roomProblem != "" {
					return invalid(roomProblem)
				}
			}
			complete := true
			for i, e := range cycle.events {
				rooms := cycleRoomsOn(cycle.cycle.Resources, e.ID)
				reserved := reservations[*e.Date]
				instructor := cycleInstructorOn(cycle.cycle.Resources, e.ID)
				next, placement := state.assessCycleRooms(e, rooms, reserved)
				var instructors []string
				if instructor != "" {
					instructors = []string{instructor}
				}
				next, teaching := state.assessSelection(next, instructors, false, groupBreak)
				if cycle.cycle.Confirmed {
					if instructor == "" {
						teaching.Blocker = "У опубликованного цикла назначьте преподавателя"
					}
					if len(rooms) == 0 {
						placement.Blocker = "У опубликованного цикла назначьте аудиторию"
					}
				}
				if teacherProblem != "" {
					teaching.Blocker = teacherProblem
				}
				if roomProblem != "" {
					placement.Blocker = roomProblem
				}
				if out.Days != nil {
					out.Days[e.ID].InstructorProblem = teaching.Blocker
					out.Days[e.ID].RoomProblem = placement.Blocker
				}
				for _, opt := range []*rpc.ResourceOption{teaching, placement} {
					if opt.Blocker != "" {
						if !in.AssessResources {
							return planConflict(opt.Blocker)
						}
						hasProblems = true
					}
					if opt.Warning != "" {
						for _, w := range strings.Split(opt.Warning, "\n") {
							addWarning(w)
							if out.Days != nil {
								out.Days[e.ID].Warnings = append(out.Days[e.ID].Warnings, w)
							}
						}
					}
				}
				complete = complete && next.RoomID != nil && next.InstructorID != ""
				cycle.events[i] = next
				state.addAssignedCycleDay(next)
				assessed = append(assessed, next)
			}
			cycle.cycle.Confirmed = complete
		}
		if in.InstructorOptionsForEvent != nil && in.AssessResources {
			state.cycleInstructorChoices(cycles, *in.InstructorOptionsForEvent, out.Days)
		}
		if hasProblems {
			return nil
		}
		for _, cycle := range cycles {
			if !cycle.cycle.Confirmed {
				continue
			}
			for _, e := range cycle.events {
				if err := checkCycleOccupancy(e, state.occupied[*e.Date]); err != nil {
					return err
				}
				for _, issue := range state.catalog.check(e, state.occupied[*e.Date]) {
					if issue.Type != enums.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING {
						return planConflict(e.Date.Format("02.01") + " · " + issue.Message)
					}
				}
			}
		}
		out.Confirmation = selectionConfirmation(assessed, out.Warnings)
		if in.Preview {
			return nil
		}
		if out.Confirmation != in.Confirmation {
			return planConflict("проверьте и подтвердите предупреждения о назначении ресурсов")
		}
		now := time.Now()
		for _, cycle := range cycles {
			cycle.cycle.Revision++
			if err := tx.SaveCycle(ctx, &cycle.cycle); err != nil {
				return err
			}
			for _, e := range cycle.events {
				e.Revision++
				e.UpdatedAt = now
				if cycle.cycle.Confirmed {
					e.Status = published
				}
				if err := tx.UpdateEvent(ctx, &e); err != nil {
					return err
				}
			}
		}
		return nil
	})
	return out, err
}

func cyclesShareDate(cycles []cycleAssignment) bool {
	dates := make(map[time.Time]int)
	for _, cycle := range cycles {
		seen := make(map[time.Time]bool)
		for _, event := range cycle.events {
			seen[*event.Date] = true
		}
		for date := range seen {
			dates[date]++
			if dates[date] == len(cycles) {
				return true
			}
		}
	}
	return false
}

func cycleRoomsOn(resources models.CycleResources, id string) []string {
	if override := resources.Overrides[id]; override.RoomIDs != nil {
		return *override.RoomIDs
	}
	return resources.RoomIDs
}

func cycleRoomReservations(cycles []cycleAssignment) map[time.Time]map[string][]models.Event {
	dates := make(map[time.Time]map[string][]models.Event)
	for _, cycle := range cycles {
		for _, event := range cycle.events {
			rooms := cycleRoomsOn(cycle.cycle.Resources, event.ID)
			if len(rooms) == 0 {
				continue
			}
			day := dates[*event.Date]
			if day == nil {
				day = make(map[string][]models.Event)
				dates[*event.Date] = day
			}
			reserveCycleRooms(day, event, rooms)
		}
	}
	return dates
}

func reserveCycleRooms(day map[string][]models.Event, event models.Event, rooms []string) {
	seats := int32(1)
	if len(rooms) == 1 {
		seats = event.ExpectedAttendance
	}
	for _, id := range rooms {
		claim := models.Event{ID: event.ID, Date: event.Date, StartMinute: event.StartMinute, DurationMinutes: event.DurationMinutes,
			RoomID: new(id), ExpectedAttendance: seats}
		day[id] = append(day[id], claim)
	}
}

func (s *departmentSchedule) cycleRoomChoices(cycles []cycleAssignment, eventID string, assessments map[string]*rpc.CycleResourceAssessment) {
	type assignment struct {
		event  models.Event
		rooms  []string
		target bool
	}
	dates := make(map[time.Time][]assignment)
	for _, c := range cycles {
		for _, e := range c.events {
			target := e.ID == eventID || eventID == "" && c.cycle.Resources.Overrides[e.ID].RoomIDs == nil
			dates[*e.Date] = append(dates[*e.Date], assignment{e, cycleRoomsOn(c.cycle.Resources, e.ID), target})
		}
	}
	for date, entries := range dates {
		if !slices.ContainsFunc(entries, func(a assignment) bool { return a.target }) {
			continue
		}
		for _, room := range s.rooms {
			reserved := make(map[string][]models.Event)
			roomsFor := func(a assignment) []string {
				if a.target {
					return []string{room.ID}
				}
				return a.rooms
			}
			for _, a := range entries {
				reserveCycleRooms(reserved, a.event, roomsFor(a))
			}
			trial := departmentSchedule{catalog: s.catalog, occupied: map[time.Time][]models.Event{date: slices.Clone(s.occupied[date])}}
			trial.indexResources()
			for _, a := range entries {
				next, opt := trial.assessCycleRooms(a.event, roomsFor(a), reserved)
				if a.target {
					opt.Id = room.ID
					assessments[a.event.ID].Rooms = append(assessments[a.event.ID].Rooms, opt)
				}
				trial.addAssignedCycleDay(next)
			}
		}
	}
}

func refreshCycleAttendance(ctx context.Context, tx *storage.Storage, days []models.Event, groups []Group) error {
	dates := make([]time.Time, 0, len(days))
	for _, e := range days {
		dates = append(dates, *e.Date)
	}
	counts, err := loadPlacementAttendance(ctx, tx, dates, days[0].Audiences, groups)
	if err != nil {
		return err
	}
	for i, e := range days {
		count := counts[*e.Date]
		days[i].ExpectedAttendance = 0
		if len(count.missing) == 0 {
			days[i].ExpectedAttendance = count.known
		}
	}
	return nil
}

func (s *departmentSchedule) cycleDefaultProblems(resources models.CycleResources) (teacher, room string) {
	if _, ok := s.teacherNames[resources.InstructorID]; resources.InstructorID != "" && !ok {
		teacher = "Выберите преподавателя своей кафедры"
	}
	for _, id := range resources.RoomIDs {
		if _, ok := s.catalog.rooms[id]; !ok {
			room = "Выберите аудитории своей кафедры"
			break
		}
	}
	return teacher, room
}

func cycleInstructorOn(resources models.CycleResources, id string) string {
	if override := resources.Overrides[id]; override.InstructorID != nil {
		return *override.InstructorID
	}
	return resources.InstructorID
}

func (s *departmentSchedule) assessCycleRooms(event models.Event, rooms []string, reservations map[string][]models.Event) (models.Event, *rpc.ResourceOption) {
	event.InstructorID, event.OtherInstructors, event.SharedResources = "", nil, nil
	setRoom(&event, nil)
	event.Allocations = nil
	if reservations != nil {
		for _, room := range rooms {
			reservations[room] = reservations[room][1:]
		}
	}
	if len(rooms) > 0 && event.ExpectedAttendance <= 0 {
		return event, &rpc.ResourceOption{Blocker: event.Date.Format("02.01") + " · " + missingAttendanceMessage}
	}
	for _, id := range rooms {
		if room, ok := s.catalog.rooms[id]; ok && room.Capacity <= 0 {
			return event, &rpc.ResourceOption{Blocker: "Укажите вместимость аудитории " + room.Name}
		}
	}
	next, opt := s.assessSelectionWithReservations(event, rooms, true, groupBreak, reservations)
	if len(rooms) == 1 && len(event.Audiences) > 1 {
		opt.Warning = strings.TrimSpace(opt.Warning + "\n" + fmt.Sprintf("%s · несколько групп назначены в одну аудиторию", event.Date.Format("02.01")))
	}
	return next, opt
}

func (s *departmentSchedule) cycleInstructorChoices(cycles []cycleAssignment, eventID string, assessments map[string]*rpc.CycleResourceAssessment) {
	targets := make(map[time.Time]map[string]bool)
	for _, cycle := range cycles {
		for _, e := range cycle.events {
			if e.ID == eventID || eventID == "" && cycle.cycle.Resources.Overrides[e.ID].InstructorID == nil {
				if targets[*e.Date] == nil {
					targets[*e.Date] = make(map[string]bool)
				}
				targets[*e.Date][e.ID] = true
			}
		}
	}
	for date, ids := range targets {
		events := slices.Clone(s.occupied[date])
		var positions []int
		for i, e := range events {
			if ids[e.ID] {
				positions = append(positions, i)
			}
		}
		trial := departmentSchedule{catalog: s.catalog, teachers: s.teachers, occupied: map[time.Time][]models.Event{date: events}}
		for _, teacher := range s.teachers {
			for _, i := range positions {
				events[i].InstructorID = teacher.Id
			}
			trial.indexResources()
			for _, i := range positions {
				e := events[i]
				opt := trial.cycleInstructorOption(e, teacher.Id)
				assessments[e.ID].Instructors = append(assessments[e.ID].Instructors, opt)
			}
		}
	}
}

func (s *departmentSchedule) addAssignedCycleDay(event models.Event) {
	date := *event.Date
	day := s.days[date]
	if day.rooms == nil {
		day = departmentDay{rooms: make(map[string][]int), instructors: make(map[string][]int), groups: make(map[string][]int)}
	}
	i := len(day.events)
	day.events = append(day.events, event)
	for _, room := range event.RoomUses() {
		day.rooms[room.RoomID] = append(day.rooms[room.RoomID], i)
	}
	for _, teacher := range event.InstructorIDs() {
		day.instructors[teacher] = append(day.instructors[teacher], i)
	}
	for _, a := range event.Audiences {
		day.groups[a.Group] = append(day.groups[a.Group], i)
	}
	s.days[date], s.occupied[date] = day, day.events
}
