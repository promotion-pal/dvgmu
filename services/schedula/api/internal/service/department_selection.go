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
		shared := slices.ContainsFunc(occupied, func(other models.Event) bool {
			if other.ID == event.ID || !other.Timed() || !intersects(*event.StartMinute, event.EndMinute(), *other.StartMinute, other.EndMinute()) {
				return false
			}
			return slices.ContainsFunc(selectedIDs(other, rooms), func(id string) bool { return slices.Contains(ids, id) })
		})
		if shared {
			msg := "Преподаватель ведёт несколько пар одновременно"
			if rooms {
				msg = "Аудитория используется несколькими парами одновременно"
			}
			warnings = append(warnings, msg)
		}
	}
	return warnings
}

func (s *departmentSchedule) assessSelection(event models.Event, ids []string, rooms bool, minBreak int32) (models.Event, *rpc.ResourceOption) {
	day := event.Date.Format(time.DateOnly)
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
	var available []int32
	var warnings []string
	gap := &rpc.DayGap{Date: day}
	for _, id := range ids {
		var label string
		positions := occupied.instructors[id]
		if rooms {
			r, ok := s.catalog.rooms[id]
			if !ok {
				opt.Blocker = "Выберите аудиторию своей кафедры"
				return event, opt
			}
			label = r.Name
			positions = occupied.rooms[id]
			s.eventBuffer = occupied.selectEvents(positions, s.eventBuffer)
			free, known := freeSeats(event, r, s.eventBuffer)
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
			for _, b := range s.catalog.bookings[*event.Date] {
				if b.RoomID == id && max(*event.StartMinute-b.StartMinute-b.DurationMinutes, b.StartMinute-event.EndMinute()) < minBreak {
					opt.Blocker = day + " · бронь " + label + " " + clock(b.StartMinute) + "–" + clock(b.StartMinute+b.DurationMinutes)
					return event, opt
				}
			}
		} else {
			name, ok := s.teacherNames[id]
			if !ok {
				opt.Blocker = "Выберите преподавателя своей кафедры"
				return event, opt
			}
			label = name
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
					warnings = append(warnings, day+" · "+label+" одновременно занят на другой паре "+clock(*other.StartMinute)+"–"+clock(other.EndMinute()))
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
			opt.Blocker = fmt.Sprintf("%s · участников %d, доступно мест %d в выбранных аудиториях", day, event.ExpectedAttendance, total)
			return event, opt
		}
		remaining := event.ExpectedAttendance
		for i := range uses {
			seats := min(available[i], remaining-int32(len(uses)-i-1))
			if seats <= 0 {
				opt.Blocker = day + " · нет свободных мест в аудитории " + uses[i].Room.Name
				return event, opt
			}
			uses[i].Seats = seats
			remaining -= seats
			room := uses[i].Room
			if occupiedSeats := room.Capacity - available[i]; room.Capacity > 0 && occupiedSeats > 0 {
				warnings = append(warnings, fmt.Sprintf("%s · %s · %d / %d мест", day, room.Name, occupiedSeats+seats, room.Capacity))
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
