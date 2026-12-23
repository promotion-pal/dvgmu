package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	pb "fesmu/contract/facilities/service"
	"google.golang.org/protobuf/encoding/protojson"
)

type plan struct {
	Floors []struct {
		Floor int
		Rooms []struct{ Number, Name, Kind string }
	}
}

type source struct {
	ID                 int64
	Title, Description string
	Floor              *int
	Room, Location     int
	Raw                json.RawMessage
}

type site struct {
	ID, Name           string
	Floors             []int
	Archived, Clinical bool
}

type room struct {
	ID, Name, SiteID, RoomNumber string
	Floor                        *int
	Archived                     bool
	Revision                     int64
}

type link struct {
	LegacyID           int64
	RoomID, Key, Issue string
	Create             json.RawMessage `json:",omitempty"`
	Update             json.RawMessage `json:",omitempty"`
	Revision           int64           `json:",omitempty"`
	Existing           bool
}

type count struct{ Floor, Eligible, Keys, Linked, LinkedKeys, Excluded, Ambiguous, Unmatched int }
type contour struct {
	Floor, Index        int
	Key, RoomID, Status string
	LegacyID            int64
}
type manifest struct {
	reserved      map[string]bool
	changedSource map[int64]bool
	Apply         bool
	Sites         []site
	CreateSite    *site `json:",omitempty"`
	Sources       []source
	Rooms         []room
	Links         []link
	OrphanLinks   []link `json:",omitempty"`
	Assets        []asset
	Floors        []count
	Contours      []contour
}

var campus = regexp.MustCompile(`^(учебный )?корпус *(№|no\.?)? *1( *\([^)]*\))?$`)
var prefix = regexp.MustCompile(`^(№|no\.?) *([0-9])`)
var roomPrefix = regexp.MustCompile(`^(?:аудитория|ауд\.|кабинет|зал) *`)
var numberTitle = regexp.MustCompile(`^([0-9]+)([а-яa-z]?)$`)

func norm(s string) string {
	return strings.ReplaceAll(strings.ToLower(strings.Join(strings.Fields(s), " ")), "ё", "е")
}

func number(s string) string             { return prefix.ReplaceAllString(norm(s), "$2") }
func key(floor int, label string) string { return fmt.Sprintf("%d:%s", floor, number(label)) }

func (s source) label() (string, bool) {
	parts := numberTitle.FindStringSubmatch(number(roomPrefix.ReplaceAllString(norm(s.Title), "")))
	if parts == nil {
		return norm(s.Title), s.Room == 0 && norm(s.Title) != ""
	}
	return parts[1] + parts[2], strconv.Itoa(s.Room) == parts[1]
}

func (m *manifest) firstBuildings() []site {
	var sites []site
	for _, s := range m.Sites {
		if !s.Archived && !s.Clinical && campus.MatchString(norm(s.Name)) {
			sites = append(sites, s)
		}
	}
	return sites
}

var typeCodes = map[int]string{1: "office", 2: "classroom", 3: "laboratory", 4: "warehouse", 5: "common_area"}

func (s source) details(id, siteID string) *pb.Room {
	details := &pb.Room{Id: id, Name: s.Title, SiteId: siteID, Floor: new(int32(*s.Floor)), Description: &s.Description}
	if s.Room > 0 {
		label, _ := s.label()
		details.RoomNumber = strings.ToUpper(label)
	}
	if code := typeCodes[s.Location]; code != "" {
		details.TypeCode = &code
	}
	return details
}

func (m *manifest) match(p plan, existing map[int64]string, create bool) {
	sites := m.firstBuildings()
	eligible := map[string]bool{}
	levels := map[string]map[int]bool{}
	for _, f := range p.Floors {
		for i, r := range f.Rooms {
			c := contour{Floor: f.Floor, Index: i, Status: "excluded"}
			if r.Number != "" {
				n := number(r.Number)
				if levels[n] == nil {
					levels[n] = map[int]bool{}
				}
				levels[n][f.Floor] = true
				c.Key = key(f.Floor, n)
			} else if r.Kind == "room" && r.Name != "" && !strings.HasPrefix(r.Name, "Неподписан") {
				name := r.Name
				if name == "Биб." {
					name = "Библиотека"
				}
				c.Key = key(f.Floor, name)
			}
			if c.Key != "" {
				eligible[c.Key] = r.Number != ""
			}
			m.Contours = append(m.Contours, c)
		}
	}
	duplicates := map[string]int{}
	for _, s := range m.Sources {
		if s.Floor != nil {
			label, _ := s.label()
			duplicates[key(*s.Floor, label)]++
		}
	}
	used := map[string]bool{}
	for _, rid := range existing {
		used[rid] = true
	}
	present := map[string]bool{}
	for _, r := range m.Rooms {
		present[r.ID] = true
	}
	confirmed := map[string]int64{}
	ambiguous := map[string]bool{}
	for _, s := range m.Sources {
		label, valid := s.label()
		var k string
		if s.Floor != nil {
			k = key(*s.Floor, label)
		}
		numbered, onPlan := eligible[k]
		if !onPlan {
			numbered = s.Room > 0
		}
		l := link{LegacyID: s.ID, Key: k, RoomID: existing[s.ID], Existing: existing[s.ID] != ""}
		id := fmt.Sprintf("%s-%d", seedSiteID, s.ID)
		var candidates []room
		var incomplete bool
		if len(sites) == 1 {
			for _, r := range m.Rooms {
				if r.SiteID != sites[0].ID {
					continue
				}
				n := number(r.RoomNumber)
				if numbered && n == "" && number(roomPrefix.ReplaceAllString(norm(r.Name), "")) == label ||
					!numbered && norm(r.Name) == label && n != "" {
					incomplete = true
				}
				if (numbered && n == label) || (!numbered && n == "" && norm(r.Name) == label) {
					candidates = append(candidates, r)
				}
			}
		}
		switch {
		case len(sites) != 1 || sites[0].ID == "" || sites[0].ID != strings.TrimSpace(sites[0].ID) || sites[0].ID == "schedula-remote":
			l.Issue = "Не определён единственный действующий корпус № 1"
		case s.Floor == nil || norm(s.Description) != fmt.Sprintf("учебный корпус № 1, %d этаж", *s.Floor):
			l.Issue = "Корпус и этаж источника не подтверждены"
		case s.ID <= 0 || !valid || numbered != (s.Room != 0) || (!numbered && !onPlan):
			l.Issue = "Номер, название или этаж не подтверждены планом"
		case duplicates[k] > 1 || len(candidates) > 1:
			l.Issue = "Несколько записей для одного помещения"
			ambiguous[k] = true
		case !slices.Contains(sites[0].Floors, *s.Floor):
			l.Issue = "Этаж отсутствует в корпусе"
		case incomplete:
			l.Issue = "Найдена похожая карточка с неполным или другим расположением"
			ambiguous[k] = true
		case l.Existing && (m.changedSource[s.ID] || len(candidates) != 1 || candidates[0].ID != l.RoomID):
			l.Issue = "Сохранённая связь расходится с текущим расположением или архивирована"
		case len(candidates) == 1:
			r := candidates[0]
			if !l.Existing && r.ID != id && (present[id] || strings.HasPrefix(r.ID, seedSiteID+"-")) {
				l.Issue = "Идентификатор импортированной карточки не совпадает с источником"
			} else if r.Floor == nil || *r.Floor != *s.Floor {
				l.Issue = "Этаж помещения не указан или не совпадает с источником"
			} else if r.Archived || (used[r.ID] && !l.Existing) || r.ID == "" || r.ID == "schedula-remote" || strings.TrimSpace(r.ID) != r.ID || len(r.ID) > 128 {
				l.Issue = "Архив, некорректный ID или занятая связь"
			} else {
				l.RoomID = r.ID
			}
		case !create || !onPlan:
			l.Issue = "Нет соответствия в Facilities"
		default:
			if m.reserved[id] || used[id] || present[id] {
				l.Issue = "Идентификатор импорта занят"
				break
			}
			details := s.details(id, sites[0].ID)
			data, err := protojson.Marshal(details)
			if err != nil {
				l.Issue = err.Error()
				break
			}
			l.Create = data
			l.RoomID = id
			m.Rooms = append(m.Rooms, room{ID: id, SiteID: sites[0].ID, Floor: s.Floor, Name: s.Title, RoomNumber: details.RoomNumber})
		}
		if l.RoomID != "" && l.Issue == "" {
			used[l.RoomID] = true
			confirmed[l.RoomID] = s.ID
		}
		m.Links = append(m.Links, l)
	}
	m.coverage(p, sites, levels, eligible, confirmed, ambiguous)
}

func (m *manifest) coverage(p plan, sites []site, levels map[string]map[int]bool, eligible map[string]bool, confirmed map[string]int64, ambiguous map[string]bool) {
	matches := map[string][]string{}
	if len(sites) == 1 {
		for _, r := range m.Rooms {
			if r.Archived || r.SiteID != sites[0].ID {
				continue
			}
			n := number(r.RoomNumber)
			floor := r.Floor
			if floor == nil {
				if len(levels[n]) != 1 {
					continue
				}
				for f := range levels[n] {
					floor = &f
				}
			}
			if !slices.Contains(sites[0].Floors, *floor) {
				continue
			}
			label := n
			if n == "" {
				label = norm(r.Name)
			}
			k := key(*floor, label)
			if numbered, ok := eligible[k]; ok && numbered == (n != "") {
				matches[k] = append(matches[k], r.ID)
			}
		}
	}
	for _, f := range p.Floors {
		stats := count{Floor: f.Floor}
		seen := map[string]bool{}
		for i := range m.Contours {
			c := &m.Contours[i]
			if c.Floor != f.Floor {
				continue
			}
			if c.Key == "" {
				stats.Excluded++
				continue
			}
			stats.Eligible++
			ids := matches[c.Key]
			switch {
			case len(ids) == 1:
				c.Status, c.RoomID, c.LegacyID = "linked", ids[0], confirmed[ids[0]]
				stats.Linked++
				if !seen[c.Key] {
					stats.LinkedKeys++
				}
			case len(ids) > 1 || ambiguous[c.Key] || len(sites) > 1:
				c.Status = "ambiguous"
				stats.Ambiguous++
			default:
				c.Status = "unmatched"
				stats.Unmatched++
			}
			seen[c.Key] = true
		}
		stats.Keys = len(seen)
		m.Floors = append(m.Floors, stats)
	}
}
