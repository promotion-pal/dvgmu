package service

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/schedula/entity"
)

func TestPeakSeatsInSharedRoom(t *testing.T) {
	day := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	room := models.Room{ID: "hall", Capacity: 40}
	event := func(start, duration, seats int32) models.Event {
		return models.Event{Date: &day, StartMinute: &start, DurationMinutes: duration, RoomID: &room.ID, Room: room, ExpectedAttendance: seats}
	}
	target := event(600, 120, 15)
	target.ID = "selected"
	first := event(580, 70, 20)
	second := event(650, 100, 25)
	outside := event(720, 100, 40)
	occupied := []models.Event{first, second, outside, target}
	if free, ok := freeSeats(target, room, occupied); !ok || free != 15 {
		t.Fatalf("adjacent groups: %d %v", free, ok)
	}
	*second.StartMinute = 649
	if free, ok := freeSeats(target, room, occupied); !ok || free != 0 {
		t.Fatalf("overlap: %d %v", free, ok)
	}
	occupied[1].ExpectedAttendance = 0
	if _, ok := freeSeats(target, room, occupied); ok {
		t.Fatal("unknown group size allowed for shared room")
	}
}

func TestDepartmentRoomOptionCountsBusyDates(t *testing.T) {
	first := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	second, third := first.AddDate(0, 0, 7), first.AddDate(0, 0, 14)
	room := models.Room{ID: "hall", Name: "Аудитория 214", Capacity: 40, ClosesAt: 1335}
	start := int32(600)
	lesson := []models.Event{
		{ID: "first", Date: &first, StartMinute: &start, DurationMinutes: 120, ExpectedAttendance: 10},
		{ID: "second", Date: &second, StartMinute: &start, DurationMinutes: 120, ExpectedAttendance: 10},
		{ID: "third", Date: &third, StartMinute: &start, DurationMinutes: 120, ExpectedAttendance: 10},
	}
	state := departmentSchedule{
		catalog: catalog{
			rooms: map[string]models.Room{room.ID: room},
			bookings: map[time.Time][]models.Booking{
				first: {{RoomID: room.ID, StartMinute: 600, DurationMinutes: 45}},
				third: {{RoomID: room.ID, StartMinute: 730, DurationMinutes: 45}},
			},
		},
		occupied: map[time.Time][]models.Event{
			second: {
				{ID: "other-a", Date: &second, StartMinute: &start, DurationMinutes: 90, RoomID: &room.ID, Room: room, ExpectedAttendance: 10},
				{ID: "other-b", Date: &second, StartMinute: &start, DurationMinutes: 90, RoomID: &room.ID, Room: room, ExpectedAttendance: 5},
			},
		},
	}
	state.indexResources()
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "Занята в 1 из 3 дат" || opt.Blocker == "" {
		t.Fatalf("room blocked by a booking on the first date: %v", opt)
	}
	delete(state.catalog.bookings, first)
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "Совмещение в 1 из 3 дат" || opt.Blocker != "" {
		t.Fatalf("two overlapping lessons on one date: %v", opt)
	}
	_, assessment := state.assessSelection(lesson[1], []string{room.ID}, true, 10)
	if assessment.Warning != "2026-12-14 · Аудитория 214 · 25 / 40 мест" || assessment.Blocker != "" {
		t.Fatalf("expected one warning with total room occupancy: %v", assessment)
	}
	lesson[1].ExpectedAttendance = 26
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "Занята в 1 из 3 дат" ||
		opt.Blocker != "2026-12-14 · участников 26, доступно мест 25 в выбранных аудиториях" {
		t.Fatalf("room blocked by insufficient seats: %v", opt)
	}
	lesson[1].ExpectedAttendance = 0
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "Занята в 1 из 3 дат" ||
		opt.Blocker != "Для распределения укажите вместимость и численность групп" {
		t.Fatalf("room blocked by unknown attendance: %v", opt)
	}
}

func TestDepartmentInstructorOptionCountsBusyDates(t *testing.T) {
	first := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	second, third := first.AddDate(0, 0, 7), first.AddDate(0, 0, 14)
	start := int32(600)
	lesson := []models.Event{
		{ID: "first", Date: &first, StartMinute: &start, DurationMinutes: 120},
		{ID: "second", Date: &second, StartMinute: &start, DurationMinutes: 120},
		{ID: "third", Date: &third, StartMinute: &start, DurationMinutes: 120, InstructorID: "teacher"},
	}
	state := departmentSchedule{
		teachers: []*pb.Instructor{{Id: "teacher", Name: "Иванов Михаил"}},
		occupied: map[time.Time][]models.Event{
			first: {
				{ID: "other-a", Date: &first, StartMinute: &start, DurationMinutes: 90, InstructorID: "teacher"},
				{ID: "other-b", Date: &first, StartMinute: &start, DurationMinutes: 120, InstructorID: "teacher"},
			},
			second: {{ID: "other-c", Date: &second, StartMinute: &start, DurationMinutes: 90, InstructorID: "teacher"}},
			third: {
				lesson[2],
				{ID: "other-d", Date: &third, StartMinute: &start, DurationMinutes: 90, InstructorID: "teacher", Status: cancelled},
			},
		},
	}
	state.indexResources()
	if opt := state.option(lesson, "teacher", false, 10); opt.Warning != "Занят в 2 из 3 дат" || opt.Blocker != "" {
		t.Fatalf("count distinct overlapping dates without cancelled or current lessons: %v", opt)
	}
	_, assessment := state.assessSelection(lesson[1], []string{"teacher"}, false, 10)
	if assessment.Warning != "2026-12-14 · Иванов Михаил одновременно занят на другой паре 10:00–11:30" || assessment.Blocker != "" {
		t.Fatalf("expected a detailed warning for the selection preview: %v", assessment)
	}
	near := models.Event{ID: "near", Date: &first, StartMinute: new(int32(560)), DurationMinutes: 35, InstructorID: "teacher"}
	state.occupied[first] = append([]models.Event{near}, state.occupied[first]...)
	state.indexResources()
	if opt := state.option(lesson, "teacher", false, 10); opt.Warning != "Занят в 2 из 3 дат" || opt.Blocker == "" {
		t.Fatalf("keep the overlap count alongside a break blocker: %v", opt)
	}
}

func TestDepartmentOptionKeepsTravelForSecondaryInstructor(t *testing.T) {
	day := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	from := models.Room{ID: "from", SiteID: "campus-a", Capacity: 40, ClosesAt: 1335}
	to := models.Room{ID: "to", SiteID: "campus-b", Capacity: 40, ClosesAt: 1335}
	state := departmentSchedule{
		catalog: catalog{
			rooms:  map[string]models.Room{to.ID: to},
			travel: map[[2]string]int32{{from.SiteID, to.SiteID}: 30},
		},
		occupied: map[time.Time][]models.Event{day: {
			{ID: "earlier", Date: &day, StartMinute: new(int32(550)), DurationMinutes: 50, RoomID: &from.ID, Room: from,
				InstructorID: "guest", OtherInstructors: []string{"shared"}},
			{ID: "unrelated", Date: &day, StartMinute: new(int32(600)), DurationMinutes: 20, InstructorID: "other"},
		}},
	}
	state.indexResources()
	target := models.Event{ID: "target", Date: &day, StartMinute: new(int32(620)), DurationMinutes: 45,
		ExpectedAttendance: 10, InstructorID: "teacher", OtherInstructors: []string{"shared"}}
	_, assessment := state.assessSelection(target, []string{to.ID}, true, 10)
	if assessment.Blocker != "2026-12-07 · На переход 20 мин, требуется 30 мин" {
		t.Fatalf("secondary instructor travel was not retained: %v", assessment)
	}
}
