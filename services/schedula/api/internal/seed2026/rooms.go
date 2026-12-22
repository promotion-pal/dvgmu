package seed2026

import (
	"context"
	_ "embed"
	"encoding/csv"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	enums "fesmu/contract/schedula/enum"
)

//go:embed rooms.csv
var screen string

type Facilities struct {
	URL, Token     string
	LectureHallIDs []string
}

type assignment struct {
	site, number, ref, id string
	hall, shared          bool
	sources               string
}

type position struct{ item, date int }

type binding struct {
	room  assignment
	dates [][]position
}

func readScreen(entries []entry) ([]binding, error) {
	rows, err := csv.NewReader(strings.NewReader(screen)).ReadAll()
	if err != nil {
		return nil, err
	}
	if len(rows) < 2 || strings.Join(rows[0], ",") != "source,subject,groups,dates,site,number,screen" {
		return nil, errors.New("проверьте заголовок rooms.csv")
	}
	slots := map[string]position{}
	for i, e := range entries {
		if e.kind == enums.EventType_EVENT_TYPE_CYCLE {
			continue
		}
		for j, day := range e.dates {
			if day < screenStart {
				continue
			}
			key := fmt.Sprintf("%s %s@%02d:%02d", e.source, day, e.starts[j]/60, e.starts[j]%60)
			if _, ok := slots[key]; ok {
				return nil, fmt.Errorf("неоднозначное занятие %s", key)
			}
			slots[key] = position{i, j}
		}
	}
	var bindings []binding
	for _, row := range rows[1:] {
		sources := strings.Split(row[0], "+")
		room := assignment{site: row[4], number: row[5], ref: row[6], sources: row[0], shared: len(sources) > 1}
		if room.site == "" || room.number == "" || room.ref == "" || len(strings.Fields(row[3])) == 0 {
			return nil, fmt.Errorf("%s · пустая привязка аудитории", row[0])
		}
		b := binding{room: room}
		for _, token := range strings.Fields(row[3]) {
			var members []position
			var groups []string
			for n, source := range sources {
				key := source + " " + token
				at, ok := slots[key]
				if !ok {
					return nil, fmt.Errorf("%s · повторная привязка или нет занятия", key)
				}
				delete(slots, key)
				e := &entries[at.item]
				if e.subject != row[1] {
					return nil, fmt.Errorf("%s · изменилась дисциплина", key)
				}
				if room.shared && len(b.dates) > 0 && at.item != b.dates[0][n].item {
					return nil, fmt.Errorf("%s · меняется состав нагрузки", key)
				}
				if n > 0 {
					first := entries[members[0].item]
					if first.department != e.department || first.kind != e.kind || first.hours != e.hours {
						return nil, fmt.Errorf("%s · несовместимые занятия", key)
					}
				}
				for _, g := range e.audiences {
					groups = append(groups, g.Group)
				}
				if e.rooms == nil {
					e.rooms = make([]assignment, len(e.dates))
				}
				e.rooms[at.date] = room
				members = append(members, at)
			}
			if strings.Join(groups, " ") != row[2] {
				return nil, fmt.Errorf("%s · изменились группы", row[0])
			}
			b.dates = append(b.dates, members)
		}
		bindings = append(bindings, b)
	}
	return bindings, nil
}

func canonical(s string) string {
	return strings.ToLower(strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '№' {
			return -1
		}
		return r
	}, s))
}

var hallNumber = regexp.MustCompile(`(?i)^(?:лекционный\s+)?зал\s*№?\s*([0-9]+)(?:$|[\s(]|[.,](?:\s|$))`)
var roomNumber = regexp.MustCompile(`(?i)^ауд(?:итория|\.)?\s*№?\s*([0-9]+[а-яa-z]?)(?:$|[\s(]|[.,](?:\s|$))`)

func physicalNumber(r models.Room) string {
	if m := hallNumber.FindStringSubmatch(strings.TrimSpace(r.Name)); m != nil {
		return "зал " + m[1]
	}
	if r.RoomNumber != "" {
		return r.RoomNumber
	}
	if m := roomNumber.FindStringSubmatch(strings.TrimSpace(r.Name)); m != nil {
		return m[1]
	}
	return ""
}

type roomCatalog struct {
	rooms       map[[2]string][]models.Room
	departments map[string][]int32
	halls       []string
}

func (c roomCatalog) resolve(a assignment, e entry) (assignment, string) {
	matches := c.rooms[[2]string{canonical(a.site), canonical(a.number)}]
	if len(matches) == 0 {
		return a, "нет действующей карточки"
	}
	if len(matches) != 1 {
		return a, "несколько карточек"
	}
	r := matches[0]
	if r.Capacity <= 0 {
		return a, "не указана вместимость"
	}
	owners := c.departments[r.ID]
	if slices.Contains(c.halls, r.ID) && len(owners) == 0 && (e.kind == enums.EventType_EVENT_TYPE_LECTURE || a.shared) {
		a.hall = true
	} else if len(owners) != 1 || owners[0] != e.department || slices.Contains(c.halls, r.ID) {
		return a, fmt.Sprintf("проверить кафедру %d и список лекционных залов", e.department)
	}
	a.id = r.ID
	return a, ""
}

func (r *Report) roomIssue(e entry, j int, why string) {
	a := e.rooms[j]
	r.RoomConflicts = append(r.RoomConflicts, fmt.Sprintf("| %s %02d:%02d | %s | %s | %s · %s | %s |", e.dates[j], e.starts[j]/60, e.starts[j]%60, a.sources, a.ref, a.site, a.number, strings.NewReplacer("|", "/", "\n", " ").Replace(why)))
}

func (r *Report) resolveRooms(ctx context.Context, store *storage.Storage, entries []entry, halls []string) ([]binding, error) {
	bindings, err := readScreen(entries)
	if err != nil {
		return nil, err
	}
	rooms, err := store.Rooms(ctx)
	if err != nil {
		return nil, err
	}
	links, err := store.DepartmentRooms(ctx)
	if err != nil {
		return nil, err
	}
	c := roomCatalog{rooms: map[[2]string][]models.Room{}, departments: map[string][]int32{}, halls: halls}
	for _, room := range rooms {
		if room.Remote() || room.SiteID == "" || room.Site.Archived || room.DirectoryRevision <= 0 || room.Site.DirectoryRevision <= 0 {
			continue
		}
		k := [2]string{canonical(room.Site.Name), canonical(physicalNumber(room))}
		c.rooms[k] = append(c.rooms[k], room)
	}
	for _, link := range links {
		c.departments[link.RoomID] = append(c.departments[link.RoomID], link.DepartmentID)
	}
	var shared []binding
	for _, b := range bindings {
		resolved, why := c.resolve(b.room, entries[b.dates[0][0].item])
		r.Candidates += len(b.dates)
		if b.room.shared {
			r.SharedCandidates += len(b.dates)
		}
		for _, members := range b.dates {
			if why != "" {
				lead := members[0]
				r.roomIssue(entries[lead.item], lead.date, why)
				continue
			}
			for _, at := range members {
				entries[at.item].rooms[at.date] = resolved
			}
		}
		if resolved.shared && resolved.id != "" {
			b.room = resolved
			shared = append(shared, b)
		}
	}
	return shared, nil
}
