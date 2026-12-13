package service

import (
	"regexp"
	"strings"
	"time"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
)

func eventProto(e models.Event, c catalog) *pb.Event {
	status := e.Status
	if status == published && e.Date != nil && c.holidays[*e.Date] != "" {
		status = scheduleenum.EventStatus_EVENT_STATUS_TRANSFER
	}
	return eventSnapshot(e, status)
}

func eventSnapshot(e models.Event, status scheduleenum.EventStatus) *pb.Event {
	return makeEventSnapshot(e, status, false)
}

func calendarEventSnapshot(e models.Event, status scheduleenum.EventStatus) *pb.Event {
	return makeEventSnapshot(e, status, true)
}

func makeEventSnapshot(e models.Event, status scheduleenum.EventStatus, compact bool) *pb.Event {
	in := &pb.EventInput{
		Type: e.Type, Department: e.Department, StartMinute: e.StartMinute, DurationMinutes: e.DurationMinutes,
	}
	if e.Date != nil {
		in.Date = e.Date.Format(time.DateOnly)
	}
	for _, a := range e.Audiences {
		in.Audiences = append(in.Audiences, &pb.Audience{Group: a.Group, Subgroup: a.Subgroup, Course: a.Course})
	}
	result := &pb.Event{Id: e.ID, Status: status, DepartmentId: e.DepartmentID, Details: in, Subject: subjectProto(e.Subject), Change: e.ChangeType,
		LectureHallAssigned: e.LectureHallAssigned}
	result.Subject.Name = e.Title()
	room := calendarRoomProto
	if !compact {
		room = roomProto
		in.TermId, in.SubjectId, in.InstructorId = e.TermID, e.SubjectID, e.InstructorID
		in.MeetingPoint, in.ExpectedAttendance, in.Equipment = e.MeetingPoint, e.ExpectedAttendance, e.Equipment
		result.Revision, result.Recurrence = e.Revision, e.Recurrence
		if e.SeriesID != nil {
			result.SeriesId = *e.SeriesID
		}
		if e.CycleID != nil {
			result.CycleId = *e.CycleID
		}
	}
	if e.RoomID != nil {
		result.Room = room(e.Room)
		if !compact {
			in.RoomId = *e.RoomID
			if e.Room.Remote() {
				in.MeetingPoint = ""
			}
		}
	}
	for _, id := range e.InstructorIDs() {
		result.AssignedInstructors = append(result.AssignedInstructors, &pb.Instructor{Id: id})
	}
	result.RoomAllocations = roomAllocationsProto(e.Allocations, room)
	return result
}

func roomAllocationsProto(allocations []models.EventRoom, room func(models.Room) *pb.Room) []*pb.RoomAllocation {
	var result []*pb.RoomAllocation
	for _, a := range allocations {
		result = append(result, &pb.RoomAllocation{Room: room(a.Room), Seats: a.Seats})
	}
	return result
}

func calendarRoomProto(r models.Room) *pb.Room {
	out := &pb.Room{Name: r.Name, RoomNumber: r.RoomNumber, Remote: r.Remote()}
	if !out.Remote {
		out.Site = &pb.Site{Name: r.Site.Name}
		if r.Site.Name == "" {
			out.Site.Address = roomAddress(r)
		}
	}
	return out
}

func publicEventProto(e models.Event) *pb.PublicEvent {
	result := &pb.PublicEvent{
		Id: e.ID, Type: e.Type, Status: e.Status, Subject: subjectProto(e.Subject), Date: e.Date.Format(time.DateOnly),
		StartMinute: *e.StartMinute, DurationMinutes: e.DurationMinutes, Room: e.Room.Name, RoomLabel: roomLabel(e.Room),
		Change: e.ChangeType, Remote: e.Room.Remote(),
	}
	if !result.Remote {
		result.Site, result.Address = e.Room.Site.Name, roomAddress(e.Room)
	}
	if len(e.Allocations) > 0 {
		var rooms, labels []string
		for _, a := range e.Allocations {
			if display := roomLabel(a.Room); display != "" {
				labels = append(labels, display)
			}
			label := a.Room.Name
			location := a.Room.Site.Name
			if location == "" {
				location = roomAddress(a.Room)
			}
			if location != "" {
				label += " · " + location
			}
			rooms = append(rooms, label)
		}
		result.Room = strings.Join(rooms, ", ")
		result.RoomLabel = strings.Join(labels, ", ")
		result.Site = ""
		result.Address = ""
	}
	seen := make(map[string]bool)
	for _, a := range e.Audiences {
		if !seen[a.Group] {
			seen[a.Group] = true
			result.Groups = append(result.Groups, a.Group)
		}
	}
	return result
}

func subjectProto(s models.Subject) *pb.Subject {
	return &pb.Subject{Id: s.ID, Name: s.Name}
}

func siteProto(s models.Site) *pb.Site {
	return &pb.Site{Id: s.ID, Name: s.Name, Address: s.Address, MeetingPoint: s.MeetingPoint, Clinical: s.Clinical}
}

func roomProto(r models.Room) *pb.Room {
	r.Site.Address = roomAddress(r)
	out := &pb.Room{Id: r.ID, Name: r.Name, RoomNumber: r.RoomNumber, OpensAt: r.OpensAt, ClosesAt: r.ClosesAt, Site: siteProto(r.Site), Remote: r.Remote()}
	if !out.Remote {
		out.Capacity, out.Equipment = r.Capacity, r.Equipment
	}
	return out
}

func periodProto(p models.AcademicPeriod) *pb.AcademicPeriod {
	return &pb.AcademicPeriod{
		Id: p.ID, TermId: p.TermID, Type: p.Type, DateFrom: p.DateFrom.Format(time.DateOnly), DateTo: p.DateTo.Format(time.DateOnly),
		Audience: &pb.Audience{Group: p.Group, Subgroup: p.Subgroup, Course: p.Course},
	}
}

func changeProto(c models.Change) *pb.Change {
	result := &pb.Change{
		Id: c.ID, RequestingDepartmentId: c.RequestingDepartmentID, Type: c.Type, Status: c.Status, After: eventSnapshot(c.After, c.After.Status),
		SeriesDates: c.SeriesDates, Reason: c.Reason, AuthorId: c.AuthorID, AuthorName: c.AuthorName, SubmittedAt: c.SubmittedAt.UTC().Format(time.RFC3339),
		ReviewerId: c.ReviewerID, Decision: c.Decision,
	}
	if c.Type != slotChange {
		result.Before = eventSnapshot(c.Before, c.Before.Status)
	}
	if len(c.SeriesDates) > 0 {
		for _, event := range c.CycleEvents {
			result.CycleTargetDates = append(result.CycleTargetDates, event.Date.Format(time.DateOnly))
		}
	}
	if c.DecidedAt != nil {
		result.DecidedAt = c.DecidedAt.UTC().Format(time.RFC3339)
	}
	return result
}

func roomAddress(r models.Room) string {
	if r.Site.Address != "" {
		return r.Site.Address
	}
	return r.Location
}

var roomNamePrefix = regexp.MustCompile(`(?i)^ауд(?:итория|\.)?\s*`)

func trimRoomNumber(number string) string {
	return strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(number), "№"))
}

func roomLabel(r models.Room) string {
	name := strings.TrimSpace(r.Name)
	if r.Remote() {
		return name
	}
	number := trimRoomNumber(r.RoomNumber)
	place := strings.TrimSpace(r.Site.Name)
	if place == "" {
		place = strings.TrimSpace(roomAddress(r))
	}
	if number == "" && name == "" {
		return place
	}
	if place == "" {
		place = "Корпус не указан"
	}
	parts := []string{place}
	if number != "" {
		parts = append(parts, "ауд. "+number)
		nameNumber := trimRoomNumber(roomNamePrefix.ReplaceAllString(name, ""))
		if strings.EqualFold(nameNumber, number) {
			name = ""
		}
	}
	if name != "" && name != place {
		parts = append(parts, name)
	}
	return strings.Join(parts, " · ")
}
