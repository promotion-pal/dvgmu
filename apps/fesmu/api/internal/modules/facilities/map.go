package facilities

import (
	"context"
	_ "embed"
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/storage"
	pb "fesmu/contract/facilities/service"
)

//go:embed building-1.json
var buildingPlan []byte

type mapRoom struct {
	Number  string       `json:"number"`
	Polygon [][2]float64 `json:"polygon"`
}

type mapFloor struct {
	Floor   int32        `json:"floor"`
	Outline [][2]float64 `json:"outline"`
	Rooms   []mapRoom    `json:"rooms"`
}

type buildingMap struct {
	Building int        `json:"building"`
	Floors   []mapFloor `json:"floors"`
}

var numberPrefix = regexp.MustCompile(`^(№|no\.?) *([0-9])`)

type mapRoomKey struct {
	floor  int32
	number string
	name   string
}

func normalizeMapLabel(label string) string {
	return strings.ReplaceAll(strings.ToLower(strings.Join(strings.Fields(label), " ")), "ё", "е")
}

func mapNumber(number string) string {
	return numberPrefix.ReplaceAllString(normalizeMapLabel(number), "$2")
}

type mapPlan struct {
	Floors []struct {
		Floor   int32
		Outline [][2]float64
		Rooms   []struct {
			mapRoom
			Kind, Name string
		}
	}
}

var loadMapPlan = sync.OnceValues(func() (mapPlan, error) {
	var plan mapPlan
	err := json.Unmarshal(buildingPlan, &plan)
	return plan, err
})

func projectMap(site *pb.Site, records []*pb.RoomRecord) (buildingMap, error) {
	plan, err := loadMapPlan()
	if err != nil {
		return buildingMap{}, err
	}
	matches := make(map[mapRoomKey]int)
	for _, record := range records {
		room := record.GetRoom()
		if record.GetArchived() || room.GetId() == "" || room.GetSiteId() != site.Id || room.Floor == nil {
			continue
		}
		key := mapRoomKey{floor: room.GetFloor(), number: mapNumber(room.GetRoomNumber())}
		if key.number == "" {
			key.name = normalizeMapLabel(room.GetName())
		}
		matches[key]++
	}
	result := buildingMap{Building: 1, Floors: []mapFloor{}}
	for _, f := range plan.Floors {
		if !slices.Contains(site.GetFloors().GetNumbers(), f.Floor) {
			continue
		}
		floor := mapFloor{Floor: f.Floor, Outline: f.Outline}
		for _, shape := range f.Rooms {
			key := mapRoomKey{floor: f.Floor, number: mapNumber(shape.Number)}
			if key.number == "" {
				key.name = normalizeMapLabel(shape.Name)
				if shape.Kind != "room" || key.name == "" || strings.HasPrefix(key.name, "неподписан") {
					continue
				}
				if key.name == "биб." {
					key.name = "библиотека"
				}
			}
			if matches[key] == 1 {
				floor.Rooms = append(floor.Rooms, shape.mapRoom)
			}
		}
		if len(floor.Rooms) > 0 {
			result.Floors = append(result.Floors, floor)
		}
	}
	return result, nil
}

func (m *Module) basicMap(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	site, rooms, err := storage.FirstBuildingRooms(ctx, m.url, m.token)
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	plan, err := projectMap(site, rooms)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(plan)
}

func fullPlan(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if auth.RequireCan(r.Context(), auth.SectionInfrastructure, auth.ActionFetch) != nil {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(buildingPlan)
}
