package service

import (
	"fmt"
	"slices"
	"time"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
)

const missingAttendanceMessage = "Не указано число участников"
const missingInstructorMessage = "Не назначен преподаватель или наставник"

func (c catalog) checkRoom(event models.Event, events []models.Event, scope slotScope) []*pb.Issue {
	var issues []*pb.Issue
	add := func(kind scheduleenum.IssueType, message string, other *pb.EventReference) {
		if scope.departmentMove {
			other = nil
		}
		issues = append(issues, &pb.Issue{Type: kind, Message: message, Event: event.Reference(), ConflictingEvent: other})
	}
	if !event.Timed() {
		add(scheduleenum.IssueType_ISSUE_TYPE_TIME, "Не указаны дата, время или длительность", nil)
	}
	awaitingAssignments := scope.departmentMove && event.Status == draft
	if event.RoomID == nil && !awaitingAssignments {
		add(scheduleenum.IssueType_ISSUE_TYPE_ROOM, "Не назначена площадка", nil)
	}
	if !awaitingAssignments && missingInstructor(event) {
		add(scheduleenum.IssueType_ISSUE_TYPE_AUDIENCE, missingInstructorMessage, nil)
	}
	if event.ExpectedAttendance == 0 && !event.IsMakeup() {
		add(scheduleenum.IssueType_ISSUE_TYPE_AUDIENCE, missingAttendanceMessage, nil)
	}
	if (!awaitingAssignments || event.RoomID != nil) && missingClinicalDetails(event) {
		message := "Для клинического цикла укажите подгруппу, кафедру, клиническую базу с адресом и точку сбора"
		if event.Room.Remote() {
			message = "Для дистанционного клинического цикла укажите подгруппу и кафедру"
		}
		add(scheduleenum.IssueType_ISSUE_TYPE_CLINICAL_DETAILS, message, nil)
	}
	physicalRoom := event.RoomID != nil && !event.Room.Remote()
	if physicalRoom {
		if reason := event.Room.Unavailable(event.Date); reason != "" {
			add(scheduleenum.IssueType_ISSUE_TYPE_AVAILABILITY, reason, nil)
		} else if event.LectureHallAssigned && event.Room.Site.Archived {
			add(scheduleenum.IssueType_ISSUE_TYPE_AVAILABILITY, "Площадка лекционного зала находится в архиве", nil)
		}
		if scope.proposal && event.Room.Capacity <= 0 {
			add(scheduleenum.IssueType_ISSUE_TYPE_CAPACITY, "Не указана вместимость аудитории «"+roomLabel(event.Room)+"»", nil)
		} else if event.LectureHallAssigned && event.Room.Capacity <= 0 {
			add(scheduleenum.IssueType_ISSUE_TYPE_CAPACITY, "Не указана вместимость лекционного зала", nil)
		} else if event.DepartmentID != 0 && len(event.Audiences) > 1 && event.Room.Capacity <= 0 {
			add(scheduleenum.IssueType_ISSUE_TYPE_CAPACITY, "Для совместного занятия укажите вместимость аудитории", nil)
		}
		if event.Room.Capacity > 0 && event.ExpectedAttendance > event.Room.Capacity {
			add(scheduleenum.IssueType_ISSUE_TYPE_CAPACITY, fmt.Sprintf("Участников %d, мест %d", event.ExpectedAttendance, event.Room.Capacity), nil)
		}
		for _, item := range event.Equipment {
			if !slices.Contains(event.Room.Equipment, item) {
				add(scheduleenum.IssueType_ISSUE_TYPE_EQUIPMENT, "Нет оборудования «"+item+"»", nil)
			}
		}
	}
	if onSunday(event) {
		add(scheduleenum.IssueType_ISSUE_TYPE_TIME, sundayMessage, nil)
		return issues
	}
	if !event.Timed() {
		return issues
	}
	if holiday := c.holidays[*event.Date]; holiday != "" {
		add(scheduleenum.IssueType_ISSUE_TYPE_HOLIDAY, "Праздничный день: "+holiday, nil)
		return issues
	}
	for _, audience := range event.Audiences {
		if problem := c.periodProblem(event, audience); problem != "" {
			add(scheduleenum.IssueType_ISSUE_TYPE_AVAILABILITY, audienceLabel(audience)+": "+problem, nil)
		}
	}
	start, end := *event.StartMinute, event.EndMinute()
	instructors := event.InstructorIDs()
	for _, id := range instructors {
		if problem := instructorLimit(event, id, events); problem != "" {
			add(scheduleenum.IssueType_ISSUE_TYPE_INSTRUCTOR, problem, nil)
		}
	}
	if !withinTeachingDay(start, event.DurationMinutes) {
		add(scheduleenum.IssueType_ISSUE_TYPE_TIME, "Занятие выходит за границы учебного дня", nil)
	}
	if physicalRoom {
		if start < event.Room.OpensAt || end > event.Room.ClosesAt {
			add(scheduleenum.IssueType_ISSUE_TYPE_AVAILABILITY, fmt.Sprintf("Площадка доступна с %s до %s", clock(event.Room.OpensAt), clock(event.Room.ClosesAt)), nil)
		}
		for _, booking := range c.bookings[*event.Date] {
			if booking.RoomID != *event.RoomID || !intersects(start, end, booking.StartMinute, booking.StartMinute+booking.DurationMinutes) {
				continue
			}
			if booking.PriorityDepartment > 0 && booking.PriorityDepartment == event.DepartmentID {
				if scope.reportDisplacement {
					add(scheduleenum.IssueType_ISSUE_TYPE_BOOKING, "При публикации занятия подтверждённая бронь вашей аудитории будет отменена.", nil)
				}
				continue
			}
			add(scheduleenum.IssueType_ISSUE_TYPE_BOOKING, "На это время есть бронь", &pb.EventReference{
				Id: booking.ID, Title: booking.Title, Date: booking.Date.Format(time.DateOnly),
				StartMinute: &booking.StartMinute, DurationMinutes: booking.DurationMinutes,
			})
		}
	}
	for _, other := range events {
		if (event.ID != "" && event.ID == other.ID) || other.Status == cancelled || !other.Timed() || !other.Date.Equal(*event.Date) {
			continue
		}
		otherReference := func() *pb.EventReference {
			if scope.hideDraftConflicts && other.Status == draft {
				return nil
			}
			return other.Reference()
		}
		sameAudience := sharesAudience(event.Audiences, other.Audiences)
		if cycleDayConflict(event, other) {
			add(scheduleenum.IssueType_ISSUE_TYPE_GROUP, cycleDayOccupied, otherReference())
			sameAudience = false
		}
		if intersects(start, end, *other.StartMinute, other.EndMinute()) {
			if slices.ContainsFunc(instructors, func(id string) bool {
				return other.HasInstructor(id) && !approvedShare(event, other, "teacher/"+id)
			}) {
				add(scheduleenum.IssueType_ISSUE_TYPE_INSTRUCTOR, "Преподаватель уже занят", otherReference())
			}
			if sameAudience {
				add(scheduleenum.IssueType_ISSUE_TYPE_GROUP, "Группа или подгруппа уже занята", otherReference())
			}
			if physicalRoom && other.RoomID != nil && *event.RoomID == *other.RoomID {
				if event.LectureHallAssigned || other.LectureHallAssigned || !approvedShare(event, other, "room/"+*event.RoomID) {
					add(scheduleenum.IssueType_ISSUE_TYPE_ROOM, "Площадка уже занята", otherReference())
				} else {
					free, known, atLimit := roomOccupancy(event, event.Room, events)
					if problem := roomOccupancyBlocker(event.Room, free, atLimit); problem != "" {
						add(scheduleenum.IssueType_ISSUE_TYPE_ROOM, problem, otherReference())
					} else if !known {
						add(scheduleenum.IssueType_ISSUE_TYPE_CAPACITY, "Недостаточно данных о вместимости для совместного занятия", otherReference())
					} else if free < event.ExpectedAttendance {
						add(scheduleenum.IssueType_ISSUE_TYPE_CAPACITY, missingSeats(int64(event.ExpectedAttendance-free)), otherReference())
					}
				}
			}
			continue
		}
		if scope.groupBreak && sameAudience && max(start-other.EndMinute(), *other.StartMinute-end) < groupBreak {
			add(scheduleenum.IssueType_ISSUE_TYPE_GROUP, fmt.Sprintf("Между занятиями группы требуется %d минут", groupBreak), otherReference())
		}
		if event.Room.Remote() || other.Room.Remote() || event.Room.SiteID == "" || other.Room.SiteID == "" ||
			event.Room.SiteID == other.Room.SiteID || !sameAudience && !slices.ContainsFunc(instructors, other.HasInstructor) {
			continue
		}
		first, second := event, other
		if start > *other.StartMinute {
			first, second = other, event
		}
		gap := *second.StartMinute - first.EndMinute()
		minutes, known := c.travel[[2]string{first.Room.SiteID, second.Room.SiteID}]
		if (known && gap >= minutes) || !needsTravel(first, second, events) {
			continue
		}
		if known {
			add(scheduleenum.IssueType_ISSUE_TYPE_TRAVEL, fmt.Sprintf("На переход %d мин, требуется %d мин", gap, minutes), otherReference())
		} else {
			add(scheduleenum.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING, fmt.Sprintf("Переход не проверен: между площадками не указан норматив, доступно %d мин", gap), otherReference())
		}
	}
	return issues
}

func hasBlockingIssue(issues []*pb.Issue) bool {
	return slices.ContainsFunc(issues, func(issue *pb.Issue) bool {
		return issue.Type != scheduleenum.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING
	})
}

func missingInstructor(event models.Event) bool {
	return event.InstructorID == "" && (event.DepartmentID != 0 || event.Type != scheduleenum.EventType_EVENT_TYPE_COMPUTER_CLASS_TEST)
}

func missingClinicalDetails(event models.Event) bool {
	return event.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE &&
		((event.Department == "" && event.DepartmentID == 0) || len(event.Audiences) == 0 ||
			slices.ContainsFunc(event.Audiences, func(a models.Audience) bool { return a.Subgroup == "" }) ||
			!event.Room.Remote() && (event.MeetingPoint == "" || event.RoomID == nil || !event.Room.Site.Clinical || event.Room.Site.Address == ""))
}

func needsTravel(first, second models.Event, events []models.Event) bool {
	var between []models.Event
	for _, event := range events {
		if event.ID != "" && (event.ID == first.ID || event.ID == second.ID) {
			continue
		}
		if event.Status != cancelled && event.Timed() && event.Date.Equal(*first.Date) &&
			*event.StartMinute >= first.EndMinute() && event.EndMinute() <= *second.StartMinute {
			between = append(between, event)
		}
	}
	for _, id := range first.InstructorIDs() {
		if second.HasInstructor(id) && !slices.ContainsFunc(between, func(event models.Event) bool { return event.HasInstructor(id) }) {
			return true
		}
	}
	for _, a := range first.Audiences {
		for _, b := range second.Audiences {
			if !audiencesOverlap(a, b) {
				continue
			}
			shared := a
			if a.Subgroup == "" {
				shared = b
			}
			covered := slices.ContainsFunc(between, func(event models.Event) bool {
				return slices.ContainsFunc(event.Audiences, func(a models.Audience) bool {
					return a.Group == shared.Group && (a.Subgroup == "" || a.Subgroup == shared.Subgroup)
				})
			})
			if !covered {
				return true
			}
		}
	}
	return false
}

func intersects(from, to, otherFrom, otherTo int32) bool {
	return from < otherTo && otherFrom < to
}

func sharesAudience(first, second []models.Audience) bool {
	for _, a := range first {
		for _, b := range second {
			if audiencesOverlap(a, b) {
				return true
			}
		}
	}
	return false
}

func audiencesOverlap(a, b models.Audience) bool {
	return a.Group == b.Group && (a.Subgroup == "" || b.Subgroup == "" || a.Subgroup == b.Subgroup)
}

func clock(minute int32) string {
	return fmt.Sprintf("%02d:%02d", minute/60, minute%60)
}
