package seed2026

import (
	"strings"
	"testing"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/service"
	enums "fesmu/contract/schedula/enum"
)

func TestSemesterCalendarAndRooms(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	var report Report
	err = report.countSemester(entries)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = readScreen(entries); err != nil {
		t.Fatal(err)
	}
	type span struct {
		start, end int32
		source     string
	}
	slots := map[string][]span{}
	durations := service.AcademicDurations()
	var planned, placed int32
	var dates, assigned, cycles int
	for _, e := range entries {
		planned += e.planned
		if e.kind == enums.EventType_EVENT_TYPE_CYCLE && len(e.dates) > 0 {
			cycles++
			placed += e.planned
		}
		for j, day := range e.dates {
			dates++
			if day < screenStart && e.rooms != nil && e.rooms[j].ref != "" {
				t.Errorf("%s in September", e.source)
			}
			if e.kind == enums.EventType_EVENT_TYPE_CYCLE {
				continue
			}
			placed += e.hours
			if e.rooms == nil || e.rooms[j].ref == "" {
				continue
			}
			a := e.rooms[j]
			if a.shared && !strings.HasPrefix(a.sources, e.source+"+") {
				continue
			}
			assigned++
			k := a.site + " " + a.number + " " + day
			v := span{e.starts[j], e.starts[j] + durations[e.hours-1], e.source}
			for _, other := range slots[k] {
				if v.start < other.end && other.start < v.end {
					t.Errorf("overlap in %s: %s vs %s", k, e.source, other.source)
				}
			}
			slots[k] = append(slots[k], v)
		}
	}
	if planned != 104520 || placed != 104393 || planned-placed != 127 || dates != 29958 || assigned != 4144 || cycles != 964 {
		t.Fatalf("plan %d, placed %d, events %d, rooms %d, cycles %d", planned, placed, dates, assigned, cycles)
	}
	for k, n := range map[string]int{
		"Корпус №3 211 2026-12-02":   2,
		"Корпус №2 303 2026-10-05":   0,
		"Корпус №3 зал 4 2026-10-07": 0,
		"Корпус №3 306 2026-10-02":   0,
	} {
		got := 0
		for _, v := range slots[k] {
			switch v.source {
			case "осень 2026!BU20", "осень 2026!AT6", "осень 2026!AB7", "осень 2026!BG61", "осень 2026!AI30", "осень 2026!AO31":
				got++
			}
		}
		if got != n {
			t.Errorf("%s: %v", k, slots[k])
		}
	}
}

func TestScreenRoomIdentity(t *testing.T) {
	for name, want := range map[string]string{"ЗАЛ №11 Григорий Семёнович Постол": "зал 11", "Ауд. № 11": "11", "зал №1А": "", "Зал 1.1": "", "Аудитория 214/1": ""} {
		if got := physicalNumber(models.Room{Name: name}); got != want {
			t.Errorf("%s: %s", name, got)
		}
	}
	k := [2]string{"корпус1", "11"}
	a := assignment{site: "Корпус №1", number: "11"}
	e := entry{department: 32, kind: enums.EventType_EVENT_TYPE_CLASS}
	room := models.Room{ID: "real-id", Capacity: 15}
	c := roomCatalog{rooms: map[[2]string][]models.Room{k: {room}}, departments: map[string][]int32{room.ID: {32}}}
	if got, why := c.resolve(a, e); got.id != room.ID || got.hall || why != "" {
		t.Fatal(got, why)
	}
	c.departments[room.ID] = []int32{32, 31}
	if _, why := c.resolve(a, e); why == "" {
		t.Fatal("shared department room")
	}
	c.departments[room.ID] = nil
	c.halls = []string{room.ID}
	if _, why := c.resolve(a, e); why == "" {
		t.Fatal("hall on a class")
	}
	a.shared = true
	if got, why := c.resolve(a, e); why != "" || !got.hall || got.id != room.ID {
		t.Fatal(got, why)
	}
	c.departments[room.ID] = []int32{32}
	if _, why := c.resolve(a, e); why == "" {
		t.Fatal("hall with a department")
	}
	c.departments[room.ID] = nil
	a.shared = false
	e.kind = enums.EventType_EVENT_TYPE_LECTURE
	if got, why := c.resolve(a, e); why != "" || !got.hall {
		t.Fatal(got, why)
	}
	c.rooms[k] = append(c.rooms[k], models.Room{ID: "other"})
	if _, why := c.resolve(a, e); why == "" {
		t.Fatal("duplicate room number")
	}
}

func TestRevisedScreenRooms(t *testing.T) {
	entries, err := readEntries()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = readScreen(entries); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ cell, date, want string }{
		{"X51", "2026-10-12", ""}, {"X51", "2026-12-07", "3"},
		{"AA51", "2026-10-05", ""}, {"AQ63", "2026-10-07", "4"}, {"AR63", "2026-12-02", "4"},
		{"AF13", "2026-10-13", ""}, {"AO13", "2026-10-13", ""}, {"AL7", "2026-10-12", ""},
		{"BD63", "2026-11-18", "2"}, {"BE63", "2026-11-18", "3"},
		{"BD63", "2026-11-25", ""}, {"BE63", "2026-11-25", ""},
		{"BR5", "2026-10-12", ""}, {"BD6", "2026-10-05", ""}, {"BU11", "2026-10-06", ""},
		{"AV61", "2027-01-16", ""}, {"BE80", "2027-01-16", ""},
	} {
		found := false
		for _, e := range entries {
			if e.source != "осень 2026!"+tc.cell {
				continue
			}
			for j, d := range e.dates {
				if d != tc.date {
					continue
				}
				found = true
				var room assignment
				if e.rooms != nil {
					room = e.rooms[j]
				}
				if room.number != tc.want || (tc.want != "" && room.site != "Общежитие №4") {
					t.Errorf("%+v: %+v", tc, room)
				}
			}
		}
		if !found {
			t.Errorf("missing lesson %+v", tc)
		}
	}
}
