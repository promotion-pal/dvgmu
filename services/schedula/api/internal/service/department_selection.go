package service

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/domain/models"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func selectedIDs(event models.Event, rooms bool) []string {
	if !rooms {
		return event.InstructorIDs()
	}
	var ids []string
	for _, a := range event.RoomUses() {
		ids = append(ids, a.RoomID)
	}
	return ids
}

func multiplicity(rooms bool, count int) string {
	if rooms && count > 1 {
		return "Группа распределена по нескольким аудиториям"
	}
	if !rooms && count > 1 {
		return "На пару назначено несколько преподавателей"
	}
	return ""
}

func resourceWarnings(event models.Event, occupied []models.Event) []string {
	var warnings []string
	for _, rooms := range []bool{false, true} {
		ids := selectedIDs(event, rooms)
		if msg := multiplicity(rooms, len(ids)); msg != "" {
			warnings = append(warnings, msg)
		}
		if rooms && len(ids) == 1 && len(event.Audiences) > 1 {
			warnings = append(warnings, "Несколько групп или подгрупп размещены в одной аудитории")
		}
		if len(ids) == 0 || !event.Timed() {
			continue
		}
		for _, other := range occupied {
			if other.ID == event.ID || other.Status == cancelled || !other.Timed() || !other.Date.Equal(*event.Date) || !eventsOverlap(event, other) {
				continue
			}
			if !slices.ContainsFunc(selectedIDs(other, rooms), func(id string) bool { return slices.Contains(ids, id) }) {
				continue
			}
			if rooms {
				warnings = append(warnings, "Аудитория используется несколькими парами одновременно")
				break
			}
			warnings = append(warnings, "Преподаватель ведёт несколько пар одновременно · "+instructorLesson(event, other))
		}
	}
	return warnings
}

func (s *departmentSchedule) assessSelection(event models.Event, ids []string, rooms bool, minBreak int32) (models.Event, *rpc.ResourceOption) {
	return s.assessSelectionWithReservations(event, ids, rooms, minBreak, nil)
}

func (s *departmentSchedule) assessSelectionWithReservations(event models.Event, ids []string, rooms bool, minBreak int32, reservations map[string][]models.Event) (models.Event, *rpc.ResourceOption) {
	day := event.Date.Format("02.01")
	opt := &rpc.ResourceOption{}
	occupied := s.days[*event.Date]
	prefix := "teacher/"
	if rooms {
		prefix = "room/"
	}
	approved := make(map[string][]string)
	for k, v := range event.SharedResources {
		if !strings.HasPrefix(k, prefix) {
			approved[k] = v
		}
	}
	event.SharedResources = approved
	if rooms {
		setRoom(&event, nil)
		event.Allocations = nil
	} else {
		event.InstructorID = ""
		event.OtherInstructors = nil
	}
	if len(ids) == 0 {
		return event, opt
	}
	if !rooms {
		event.InstructorID = ids[0]
	}
	var uses []models.EventRoom
	var available, occupiedSeats []int32
	var warnings []string
	gap := &rpc.DayGap{Date: event.Date.Format(time.DateOnly)}
	for _, id := range ids {
		var label string
		positions := occupied.instructors[id]
		if rooms {
			r, ok := s.catalog.rooms[id]
			if !ok {
				opt.Blocker = "Выберите аудиторию своей кафедры"
				return event, opt
			}
			label = roomLabel(r)
			positions = occupied.rooms[id]
			if reason := r.Unavailable(event.Date); reason != "" {
				opt.Blocker = day + " · Недоступна · " + label + " · " + reason
				return event, opt
			}
			if *event.StartMinute < r.OpensAt || event.EndMinute() > r.ClosesAt {
				opt.Blocker = fmt.Sprintf("%s · Недоступна · %s открыта с %s до %s", day, label, clock(r.OpensAt), clock(r.ClosesAt))
				return event, opt
			}
			for _, b := range s.catalog.bookings[*event.Date] {
				if b.RoomID != id {
					continue
				}
				space := max(*event.StartMinute-b.StartMinute-b.DurationMinutes, b.StartMinute-event.EndMinute())
				if space < 0 && b.PriorityDepartment > 0 && b.PriorityDepartment == event.DepartmentID {
					warnings = append(warnings, day+" · После публикации занятия бронь будет отменена")
					continue
				}
				if space < minBreak {
					opt.Blocker = day + " · Бронь " + label + " " + clock(b.StartMinute) + "–" + clock(b.StartMinute+b.DurationMinutes)
					return event, opt
				}
			}
			s.eventBuffer = occupied.selectEvents(positions, s.eventBuffer)
			if slices.ContainsFunc(s.eventBuffer, func(other models.Event) bool {
				return other.ID != event.ID && other.LectureHallAssigned && eventsOverlap(event, other)
			}) {
				opt.Blocker = day + " · " + label + " · " + lockedLectureHall
				return event, opt
			}
			if slices.ContainsFunc(s.eventBuffer, func(other models.Event) bool {
				return other.IsMakeup() && eventsOverlap(event, other)
			}) {
				opt.Blocker = day + " · " + label + " · в аудитории отработка"
				return event, opt
			}
			free, known, atLimit := roomOccupancy(event, r, s.eventBuffer)
			occupiedSeats = append(occupiedSeats, r.Capacity-free)
			if reserved := reservations[id]; len(reserved) > 0 {
				free, known, atLimit = roomOccupancy(event, r, append(s.eventBuffer, reserved...))
			}
			if problem := roomOccupancyBlocker(r, free, atLimit); problem != "" {
				opt.Blocker = day + " · " + problem
				return event, opt
			}
			needsCapacity := free < r.Capacity || len(ids) > 1 || len(event.Audiences) > 1
			if !known || needsCapacity && (r.Capacity <= 0 || event.ExpectedAttendance <= 0) {
				opt.Blocker = "Для распределения укажите вместимость и численность групп"
				return event, opt
			}
			if r.Capacity == 0 {
				free = event.ExpectedAttendance
			}
			uses = append(uses, models.EventRoom{EventID: event.ID, RoomID: id, Room: r})
			available = append(available, free)
		} else {
			name, ok := s.teacherNames[id]
			if !ok {
				opt.Blocker = "Выберите преподавателя своей кафедры"
				return event, opt
			}
			label = name
			s.eventBuffer = occupied.selectEvents(positions, s.eventBuffer)
			if problem := instructorLimit(event, id, s.eventBuffer); problem != "" {
				details := []string{day + " · " + problem}
				var classes []string
				isCycle := isCycleEvent(event)
				for _, other := range s.eventBuffer {
					if !instructorOtherOnDay(event, other, id) {
						continue
					}
					otherIsCycle := isCycleEvent(other)
					if isCycle && !otherIsCycle {
						classes = append(classes, instructorLesson(event, other))
					} else if isCycle || otherIsCycle || eventsOverlap(event, other) {
						details = append(details, instructorLesson(event, other))
					}
				}
				if len(classes) > 0 {
					details = classes
				}
				opt.Blocker = strings.Join(details, "\n")
				return event, opt
			}
		}
		for _, i := range positions {
			other := occupied.events[i]
			if other.ID == event.ID || other.Status == cancelled || !other.Timed() {
				continue
			}
			space := max(*event.StartMinute-other.EndMinute(), *other.StartMinute-event.EndMinute())
			if space < 0 {
				key := prefix + id
				approved[key] = append(approved[key], sharedAt(event, other))
				if !rooms {
					warnings = append(warnings, label+" одновременно занят · "+instructorLesson(event, other))
				}
			} else if space < minBreak {
				opt.Blocker = fmt.Sprintf("%s · %s · перерыв %d мин при минимуме %d мин", day, label, space, minBreak)
				return event, opt
			} else {
				updateGap(gap, *event.StartMinute, event.EndMinute(), *other.StartMinute, other.EndMinute())
			}
		}
	}
	if rooms {
		var total int64
		for _, free := range available {
			total += int64(free)
		}
		if total < int64(event.ExpectedAttendance) || len(uses) > 1 && int32(len(uses)) > event.ExpectedAttendance {
			if total < int64(event.ExpectedAttendance) {
				opt.Blocker = fmt.Sprintf("%s · %s", day, missingSeats(int64(event.ExpectedAttendance)-total))
			} else {
				opt.Blocker = day + " · Выбрано больше аудиторий, чем участников"
			}
			return event, opt
		}
		remaining := event.ExpectedAttendance
		for i := range uses {
			seats := min(available[i], remaining-int32(len(uses)-i-1))
			if seats <= 0 {
				opt.Blocker = day + " · нет свободных мест · " + roomLabel(uses[i].Room)
				return event, opt
			}
			uses[i].Seats = seats
			remaining -= seats
			room := uses[i].Room
			if room.Capacity > 0 && occupiedSeats[i] > 0 {
				warnings = append(warnings, fmt.Sprintf("%s · %s · %d / %d мест", day, roomLabel(room), occupiedSeats[i]+seats, room.Capacity))
			}
		}
		setRoom(&event, &uses[0].Room)
		if len(uses) > 1 {
			event.Allocations = uses
		}
	}
	checkEvent := event
	if !rooms {
		checkEvent.Audiences = nil
	}
	s.eventBuffer = occupied.relatedEvents(checkEvent, s.eventBuffer)
	for _, issue := range s.catalog.check(checkEvent, s.eventBuffer) {
		switch issue.Type {
		case enums.IssueType_ISSUE_TYPE_TIME, enums.IssueType_ISSUE_TYPE_TRAVEL, enums.IssueType_ISSUE_TYPE_HOLIDAY:
		case enums.IssueType_ISSUE_TYPE_AVAILABILITY, enums.IssueType_ISSUE_TYPE_EQUIPMENT, enums.IssueType_ISSUE_TYPE_ROOM, enums.IssueType_ISSUE_TYPE_CAPACITY, enums.IssueType_ISSUE_TYPE_CLINICAL_DETAILS:
			if !rooms {
				continue
			}
		default:
			continue
		}
		opt.Blocker = day + " · " + issue.Message
		return event, opt
	}
	if msg := multiplicity(rooms, len(ids)); msg != "" {
		warnings = append(warnings, msg)
	}
	opt.Warning = strings.Join(warnings, "\n")
	opt.Gaps = []*rpc.DayGap{gap}
	return event, opt
}

func instructorLesson(event, other models.Event) string {
	cycle := isCycleEvent(other)
	ownSubject := other.Subject.DepartmentID == event.DepartmentID
	ownEvent := other.DepartmentID == event.DepartmentID
	label := "Пара"
	if cycle {
		label = "Цикл"
	} else if ownSubject && (ownEvent || other.DepartmentID == 0) && other.Subject.Name != "" {
		label = other.Subject.Name
	}
	date := other.Date.Format("02.01")
	interval := clock(*other.StartMinute) + "–" + clock(other.EndMinute())
	parts := []string{date, interval, label}
	if isCycleEvent(event) && !cycle {
		parts = []string{date, label + " в " + interval}
	}
	if ownEvent && ownSubject {
		if cycle && other.Subject.Name != "" {
			parts = append(parts, other.Subject.Name)
		}
		for _, a := range other.Audiences {
			parts = append(parts, strings.TrimSuffix(a.Group+"/"+a.Subgroup, "/"))
		}
	}
	var rooms []string
	for _, use := range other.RoomUses() {
		if label := roomLabel(use.Room); label != "" {
			rooms = append(rooms, label)
		}
	}
	place := "Аудитория не назначена"
	if len(rooms) > 0 {
		place = strings.Join(rooms, ", ")
	}
	return strings.Join(append(parts, place), " · ")
}

func missingSeats(count int64) string {
	word := "мест"
	if count%10 == 1 && count%100 != 11 {
		word = "места"
	}
	return fmt.Sprintf("Не хватает %d %s", count, word)
}

func selectionConfirmation(events []models.Event, warnings []string) string {
	if len(warnings) == 0 {
		return ""
	}
	hash := sha256.New()
	enc := json.NewEncoder(hash)
	enc.Encode(warnings)
	for _, event := range events {
		enc.Encode(event.ID)
		enc.Encode(event.Revision)
		enc.Encode(event.InstructorIDs())
		enc.Encode(event.SharedResources)
		for _, use := range event.RoomUses() {
			enc.Encode(use.RoomID)
			enc.Encode(use.Seats)
		}
	}
	return fmt.Sprintf("%x", hash.Sum(nil))
}
