package service

import (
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
	in := &pb.EventInput{
		TermId: e.TermID, SubjectId: e.SubjectID, Type: e.Type,
		InstructorId: e.InstructorID, Department: e.Department, StartMinute: e.StartMinute,
		DurationMinutes: e.DurationMinutes, MeetingPoint: e.MeetingPoint,
		ExpectedAttendance: e.ExpectedAttendance, Equipment: e.Equipment,
	}
	if e.Date != nil {
		in.Date = e.Date.Format(time.DateOnly)
	}
	for _, a := range e.Audiences {
		in.Audiences = append(in.Audiences, &pb.Audience{Group: a.Group, Subgroup: a.Subgroup, Course: a.Course})
	}
	result := &pb.Event{Id: e.ID, Revision: e.Revision, Status: status, DepartmentId: e.DepartmentID, Recurrence: e.Recurrence, Details: in, Subject: subjectProto(e.Subject), Change: e.ChangeType}
	if e.RoomID != nil {
		in.RoomId = *e.RoomID
		result.Room = roomProto(e.Room)
		if e.Room.Remote() {
			in.MeetingPoint = ""
		}
	}
	for _, id := range e.InstructorIDs() {
		result.AssignedInstructors = append(result.AssignedInstructors, &pb.Instructor{Id: id})
	}
	for _, a := range e.Allocations {
		result.RoomAllocations = append(result.RoomAllocations, &pb.RoomAllocation{Room: roomProto(a.Room), Seats: a.Seats})
	}
	if e.SeriesID != nil {
		result.SeriesId = *e.SeriesID
	}
	return result
}

func publicEventProto(e models.Event) *pb.PublicEvent {
	e.Room.Site.Address = roomAddress(e.Room)
	result := &pb.PublicEvent{
		Id: e.ID, Type: e.Type, Status: e.Status, Subject: subjectProto(e.Subject), Date: e.Date.Format(time.DateOnly),
		StartMinute: *e.StartMinute, DurationMinutes: e.DurationMinutes, Room: e.Room.Name,
		Change: e.ChangeType, Remote: e.Room.Remote(),
	}
	if !result.Remote {
		result.Site, result.Address = e.Room.Site.Name, e.Room.Site.Address
	}
	if len(e.Allocations) > 0 {
		var rooms []string
		for _, a := range e.Allocations {
			rooms = append(rooms, strings.Join([]string{a.Room.Name, a.Room.Site.Name}, " · "))
		}
		result.Room = strings.Join(rooms, ", ")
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
	out := &pb.Room{Id: r.ID, Name: r.Name, OpensAt: r.OpensAt, ClosesAt: r.ClosesAt, Site: siteProto(r.Site), Remote: r.Remote()}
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
		Id: c.ID, RequestingDepartmentId: c.RequestingDepartmentID, Type: c.Type, Status: c.Status, Before: eventSnapshot(c.Before, c.Before.Status), After: eventSnapshot(c.After, c.After.Status),
		SeriesDates: c.SeriesDates, Reason: c.Reason, AuthorId: c.AuthorID, AuthorName: c.AuthorName, SubmittedAt: c.SubmittedAt.UTC().Format(time.RFC3339),
		ReviewerId: c.ReviewerID, Decision: c.Decision,
	}
	if c.DecidedAt != nil {
		result.DecidedAt = c.DecidedAt.UTC().Format(time.RFC3339)
	}
	return result
}

func roomAddress(r models.Room) string {
	if r.Location != "" {
		return r.Location
	}
	return r.Site.Address
}
