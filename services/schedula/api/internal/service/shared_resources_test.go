package service

import (
	"slices"
	"strings"
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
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
	if free, known, atLimit := roomOccupancy(target, room, occupied); !known || free != 15 || atLimit {
		t.Fatalf("adjacent groups: %d %v %v", free, known, atLimit)
	}
	*second.StartMinute = 649
	if free, known, atLimit := roomOccupancy(target, room, occupied); !known || free != 0 || !atLimit {
		t.Fatalf("overlap: %d %v %v", free, known, atLimit)
	}
	occupied[1].ExpectedAttendance = 0
	if _, known, atLimit := roomOccupancy(target, room, occupied); known || !atLimit {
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
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "" ||
		!strings.Contains(opt.Blocker, "07.12 · Бронь Аудитория 214") || !strings.Contains(opt.Blocker, "14.12 · Недоступна · Аудитория 214 · одновременно идут две пары") {
		t.Fatalf("room blocked by a booking and by two pairs: %v", opt)
	}
	delete(state.catalog.bookings, first)
	state.occupied[second] = state.occupied[second][:1]
	state.indexResources()
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "Совмещение в 1 из 3 дат" || opt.Blocker != "" {
		t.Fatalf("a second lesson fits on one date: %v", opt)
	}
	_, assessment := state.assessSelection(lesson[1], []string{room.ID}, true, 10)
	if assessment.Warning != "14.12 · Аудитория 214 · 20 / 40 мест" || assessment.Blocker != "" {
		t.Fatalf("expected one warning with total room occupancy: %v", assessment)
	}
	lesson[1].ExpectedAttendance = 31
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "" || opt.Blocker != "14.12 · Не хватает 1 места" {
		t.Fatalf("room blocked by insufficient seats: %v", opt)
	}
	lesson[1].ExpectedAttendance = 0
	if opt := state.option(lesson, room.ID, true, 10); opt.Warning != "" ||
		opt.Blocker != "Для распределения укажите вместимость и численность групп" {
		t.Fatalf("room blocked by unknown attendance: %v", opt)
	}
	state.occupied[second][0].ExpectedAttendance = 40
	state.indexResources()
	if opt := state.option(lesson, room.ID, true, 10); opt.Blocker != "14.12 · Недоступна · Аудитория 214 · все места заняты" {
		t.Fatalf("room filled by one lesson: %v", opt)
	}
	room.OpensAt = 630
	state.catalog.rooms[room.ID] = room
	if _, opt := state.assessSelection(lesson[0], []string{room.ID}, true, groupBreak); !strings.Contains(opt.Blocker, "07.12 · Недоступна · Аудитория 214 открыта с 10:30") {
		t.Fatalf("room is closed during the lesson: %v", opt)
	}
}

func TestDepartmentInstructorOptionCountsBusyDates(t *testing.T) {
	first := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	second, third := first.AddDate(0, 0, 7), first.AddDate(0, 0, 14)
	start := int32(600)
	room := models.Room{ID: "hall", Name: "Аудитория 214"}
	other := func(id string, date *time.Time, name string) models.Event {
		return models.Event{ID: id, Date: date, StartMinute: &start, DurationMinutes: 90, InstructorID: "teacher",
			RoomID: &room.ID, Room: room, Subject: models.Subject{Name: name}}
	}
	lesson := []models.Event{
		{ID: "first", Date: &first, StartMinute: &start, DurationMinutes: 120},
		{ID: "second", Date: &second, StartMinute: &start, DurationMinutes: 120},
		{ID: "third", Date: &third, StartMinute: &start, DurationMinutes: 120, InstructorID: "teacher"},
	}
	state := departmentSchedule{
		teachers: []*pb.Instructor{{Id: "teacher", Name: "Иванов Михаил"}},
		occupied: map[time.Time][]models.Event{
			first:  {other("other-a", &first, "Терапия")},
			second: {other("other-b", &second, "Анатомия")},
			third: {
				lesson[2],
				{ID: "other-d", Date: &third, StartMinute: &start, DurationMinutes: 90, InstructorID: "teacher", Status: cancelled},
			},
		},
	}
	state.indexResources()
	if opt := state.option(lesson, "teacher", false, 10); !strings.HasPrefix(opt.Warning, "Одновременно занят на другой паре в 2 из 3 дат\n") || opt.Blocker != "" {
		t.Fatalf("count distinct overlapping dates without cancelled or current lessons: %v", opt)
	}
	_, assessment := state.assessSelection(lesson[1], []string{"teacher"}, false, 10)
	if assessment.Warning != "Иванов Михаил одновременно занят · 14.12 · 10:00–11:30 · Пара · Анатомия · Аудитория 214" || assessment.Blocker != "" {
		t.Fatalf("expected a detailed warning for the selection preview: %v", assessment)
	}
	state.occupied[third] = append(state.occupied[third], other("other-c", &third, "Хирургия"), other("other-e", &third, "Педиатрия"))
	state.indexResources()
	if opt := state.option(lesson, "teacher", false, 10); !strings.HasPrefix(opt.Warning, "Одновременно занят на другой паре в 2 из 3 дат · Недоступен в 1 из 3 дат\n") ||
		!strings.Contains(opt.Blocker, "21.12 · 10:00–11:30 · Пара · Хирургия · Аудитория 214") ||
		!strings.Contains(opt.Blocker, "21.12 · 10:00–11:30 · Пара · Педиатрия · Аудитория 214") {
		t.Fatalf("keep overlap and blocked dates separate with details: %v", opt)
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
	if assessment.Blocker != "07.12 · На переход 20 мин, требуется 30 мин" {
		t.Fatalf("secondary instructor travel was not retained: %v", assessment)
	}
}

func TestCycleInstructorBoundaries(t *testing.T) {
	day := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	cycle := func(id string, start, duration int32) models.Event {
		return models.Event{ID: id, CycleID: &id, Date: &day, StartMinute: &start, DurationMinutes: duration, InstructorID: "teacher"}
	}
	main := cycle("main", 540, 180)
	first, second := cycle("first", 540, 90), cycle("second", 630, 90)
	if reason := instructorLimit(main, "teacher", []models.Event{first}); reason != "" {
		t.Fatalf("a second cycle should fit: %s", reason)
	}
	if reason := instructorLimit(main, "teacher", []models.Event{first, second}); reason == "" {
		t.Fatal("a third cycle on the same day was accepted")
	}
	second.Status = cancelled
	if reason := instructorLimit(main, "teacher", []models.Event{first, second}); reason != "" {
		t.Fatalf("cancelled cycle counted: %s", reason)
	}
	class := first
	class.CycleID = nil
	class.StartMinute = new(int32(750))
	main.InstructorID, main.OtherInstructors = "another", []string{"teacher"}
	state := departmentSchedule{teachers: []*pb.Instructor{{Id: "teacher"}}, occupied: map[time.Time][]models.Event{day: {main}}}
	state.indexResources()
	if _, opt := state.assessSelection(class, []string{"teacher"}, false, groupBreak); opt.Blocker == "" {
		t.Fatal("department class assignment did not block a teacher already on a cycle")
	}
	if _, opt := state.assessSelection(main, []string{"teacher"}, false, groupBreak); opt.Blocker != "" {
		t.Fatalf("the current cycle counted as a conflict: %v", opt)
	}
	if reason := instructorLimit(main, "teacher", []models.Event{class}); reason == "" {
		t.Fatal("a cycle was accepted on a day with a regular class")
	}
	candidate := main
	candidate.ID, candidate.CycleID, candidate.Type = "", nil, enums.EventType_EVENT_TYPE_CLINICAL_CYCLE
	if reason := instructorLimit(candidate, "teacher", []models.Event{class}); reason == "" {
		t.Fatal("an unsaved clinical cycle was treated as a regular class")
	}
	class.SharedResources = map[string][]string{"teacher/teacher": {sharedAt(class, main)}}
	if !slices.ContainsFunc(state.catalog.check(class, []models.Event{main}), func(i *pb.Issue) bool {
		return i.Type == enums.IssueType_ISSUE_TYPE_INSTRUCTOR
	}) {
		t.Fatal("a prior approval bypassed the cycle and class conflict")
	}
}

func TestRegularInstructorLimitUsesConcurrentIntervals(t *testing.T) {
	day := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	class := func(id string, start, duration int32) models.Event {
		return models.Event{ID: id, Date: &day, StartMinute: &start, DurationMinutes: duration, InstructorID: "teacher"}
	}
	main := class("main", 540, 180)
	first, second := class("first", 540, 90), class("second", 630, 90)
	if reason := instructorLimit(main, "teacher", []models.Event{first, first, second}); reason != "" {
		t.Fatalf("successive or duplicate intervals counted as simultaneous: %s", reason)
	}
	second.StartMinute = new(int32(629))
	main.SharedResources = map[string][]string{"teacher/teacher": {sharedAt(main, first), sharedAt(main, second)}}
	if !slices.ContainsFunc((catalog{}).check(main, []models.Event{first, second}), func(i *pb.Issue) bool {
		return i.Type == enums.IssueType_ISSUE_TYPE_INSTRUCTOR
	}) {
		t.Fatal("a prior approval bypassed the limit of two simultaneous classes")
	}
}
