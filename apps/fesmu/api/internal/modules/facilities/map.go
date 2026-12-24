package facilities

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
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

var numberPrefix = regexp.MustCompile(`^(№|NO\.?) *([0-9])`)
var roomNumber = regexp.MustCompile(`^[0-9]{3}[А-Я]?$`)

func neutralRoom(room *pb.Room) bool {
	if room.GetId() == "" || room.Floor == nil || len(room.Closures) != 0 || room.Location != "" ||
		room.GetTypeCode() != "" && room.GetTypeCode() != "classroom" ||
		room.Purpose != pb.RoomPurpose_ROOM_PURPOSE_UNSPECIFIED && room.Purpose != pb.RoomPurpose_ROOM_PURPOSE_TEACHING ||
		room.Ownership != pb.RoomOwnership_ROOM_OWNERSHIP_UNSPECIFIED && room.Ownership != pb.RoomOwnership_ROOM_OWNERSHIP_UNIVERSITY {
		return false
	}
	if desc := room.GetDescription(); desc != "" && desc != fmt.Sprintf("Учебный корпус № 1, %d этаж", room.GetFloor()) {
		return false
	}
	number := strings.ToUpper(room.RoomNumber)
	switch strings.ToUpper(room.Name) {
	case number, "АУД. " + number, "АУДИТОРИЯ " + number, "КАБИНЕТ " + number:
		return roomNumber.MatchString(number)
	}
	return false
}

func projectMap(site *pb.Site, records []*pb.RoomRecord) (buildingMap, error) {
	var plan struct {
		Floors []struct {
			Floor   int32
			Outline [][2]float64
			Rooms   []struct {
				mapRoom
				Kind, Name string
			}
		}
	}
	if err := json.Unmarshal(buildingPlan, &plan); err != nil {
		return buildingMap{}, err
	}
	byNumber := make(map[string]*pb.Room)
	for _, record := range records {
		room := record.GetRoom()
		if record.GetArchived() || room.GetSiteId() != site.Id {
			continue
		}
		number := numberPrefix.ReplaceAllString(strings.ToUpper(strings.Join(strings.Fields(room.RoomNumber), " ")), "$2")
		if _, exists := byNumber[number]; exists || !neutralRoom(room) {
			byNumber[number] = nil
		} else {
			byNumber[number] = room
		}
	}
	result := buildingMap{Building: 1, Floors: []mapFloor{}}
	for _, f := range plan.Floors {
		if !slices.Contains(site.Floors.Numbers, f.Floor) {
			continue
		}
		floor := mapFloor{Floor: f.Floor, Outline: f.Outline}
		for _, shape := range f.Rooms {
			room := byNumber[shape.Number]
			if shape.Kind == "room" && shape.Name == "" && room != nil && room.GetFloor() == f.Floor {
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
