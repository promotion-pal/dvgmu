package facilities

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"dvgmu/api/internal/auth"
	pb "fesmu/contract/facilities/service"
)

func TestMapAccess(t *testing.T) {
	mux := http.NewServeMux()
	New("http://unused.invalid", "token", auth.NewInterceptor(nil, "issuer", "audience", "session")).Mount(mux)
	for _, path := range []string{"/facilities/map", "/facilities/map/plan"} {
		for method, want := range map[string]int{"GET": 401, "POST": 405} {
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, httptest.NewRequest(method, path, nil))
			if w.Code != want || bytes.Contains(w.Body.Bytes(), []byte("polygon")) {
				t.Errorf("%s %s: %d", method, path, w.Code)
			}
		}
	}
	for _, tc := range []struct {
		user auth.User
		want int
	}{
		{auth.User{}, 403},
		{auth.User{Roles: []string{auth.RoleStudent, auth.RoleTeacher, auth.RoleStaff}}, 403},
		{auth.User{Permissions: []string{"inventory.fetch", "schedule_drafts.post", "schedule_catalog.post"}}, 403},
		{auth.User{Permissions: []string{"infrastructure.fetch"}}, 200},
		{auth.User{Permissions: []string{"infrastructure.post"}}, 200},
		{auth.User{Roles: []string{auth.RoleAdmin}}, 200},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/facilities/map/plan", nil)
		fullPlan(w, r.WithContext(auth.WithUser(r.Context(), &tc.user)))
		if w.Code != tc.want || (tc.want == 200) != bytes.Equal(w.Body.Bytes(), buildingPlan) ||
			w.Header().Get("Cache-Control") != "private, no-store" {
			t.Errorf("plan for %v: %d", tc.user, w.Code)
		}
	}
}

func TestBasicMapProjection(t *testing.T) {
	site := &pb.Site{Id: "one", Floors: &pb.SiteFloors{Numbers: []int32{2}}}
	record := func(number string) *pb.RoomRecord {
		return &pb.RoomRecord{Room: &pb.Room{
			Id: "private", SiteId: "one", Floor: new(int32(2)), RoomNumber: number, Name: "ауд. " + number,
			Description: new("Учебный корпус № 1, 2 этаж"), Capacity: new(int32(55)),
			Equipment: []string{"private"}, Departments: &pb.RoomDepartments{Ids: []int32{12}},
			Profile: &pb.RoomProfile{AreaM2: new(21.3), ResponsibleContact: "private", Bookable: new(true)},
		}}
	}
	plan, err := projectMap(site, []*pb.RoomRecord{record("205"), record("210А")})
	if err != nil || len(plan.Floors) != 1 || len(plan.Floors[0].Rooms) != 3 {
		t.Fatalf("want two contours for 205 and one for 210А: %v", err)
	}
	data, err := json.Marshal(plan)
	if err != nil {
		t.Fatal(err)
	}
	var allowed struct {
		Building int
		Floors   []struct {
			Floor   int
			Outline [][2]float64
			Rooms   []struct {
				Number  string
				Polygon [][2]float64
			}
		}
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&allowed); err != nil {
		t.Fatal(err)
	}
	if allowed.Building != 1 || allowed.Floors[0].Floor != 2 || len(allowed.Floors[0].Outline) < 3 {
		t.Fatal("missing building outline")
	}
	for _, room := range allowed.Floors[0].Rooms {
		if room.Number != "205" && room.Number != "210А" || len(room.Polygon) < 3 {
			t.Error("unexpected room")
		}
	}
	for name, change := range map[string]func(*pb.RoomRecord){
		"archived":       func(r *pb.RoomRecord) { r.Archived = true },
		"other building": func(r *pb.RoomRecord) { r.Room.SiteId = "other" },
		"missing floor":  func(r *pb.RoomRecord) { r.Room.Floor = nil },
		"wrong floor":    func(r *pb.RoomRecord) { r.Room.Floor = new(int32(3)) },
		"unmapped":       func(r *pb.RoomRecord) { r.Room.RoomNumber = "999" },
	} {
		r := record("205")
		change(r)
		got, err := projectMap(site, []*pb.RoomRecord{r})
		if err != nil || len(got.Floors) != 0 {
			t.Errorf("%s: %v, %d visible floors", name, err, len(got.Floors))
		}
	}
	for _, duplicate := range []string{"210А", "№ 210а", "No. 210А"} {
		other := record(duplicate)
		other.Room.Name = "Охрана"
		got, err := projectMap(site, []*pb.RoomRecord{record("210А"), other})
		if err != nil || len(got.Floors) != 0 {
			t.Errorf("ambiguous %q: %v", duplicate, err)
		}
	}
}

func TestBasicMapSourceCoverage(t *testing.T) {
	var source struct {
		Floors []struct {
			Floor   int32
			Outline [][2]float64
			Rooms   []struct {
				Number, Name string
				Polygon      [][2]float64
			}
		}
	}
	if err := json.Unmarshal(buildingPlan, &source); err != nil {
		t.Fatal(err)
	}
	names := map[string]string{
		"Биб.":             "  БИБЛИОТЕКА ",
		"Приёмная ректора": "Приемная   ректора",
		"Актовый зал":      "Актовый зал",
	}
	site := &pb.Site{Id: "one", Floors: &pb.SiteFloors{Numbers: []int32{1, 2, 3, 4, 5}}}
	want := buildingMap{Building: 1}
	var records []*pb.RoomRecord
	var numbered, unnumbered int
	for _, f := range source.Floors {
		floor := mapFloor{Floor: f.Floor, Outline: f.Outline}
		seen := make(map[string]bool)
		for _, shape := range f.Rooms {
			name, named := names[shape.Name]
			if shape.Number == "" && !named {
				continue
			}
			floor.Rooms = append(floor.Rooms, mapRoom{Number: shape.Number, Polygon: shape.Polygon})
			key := shape.Number + ":" + name
			if seen[key] {
				continue
			}
			seen[key] = true
			number := shape.Number
			if number != "" {
				numbered++
				number = "№ " + strings.ToLower(number)
				name = "private room"
			} else {
				unnumbered++
			}
			records = append(records, &pb.RoomRecord{Room: &pb.Room{
				Id: key, SiteId: site.Id, Floor: new(f.Floor), Name: name, RoomNumber: number,
				TypeCode: new("private type"), Location: "private location", Description: new("private description"),
				Purpose:   pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING,
				Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL,
				Closures:  []*pb.Closure{{Reason: "private closure"}},
			}})
		}
		want.Floors = append(want.Floors, floor)
	}
	if len(records) != 207 || numbered != 204 || unnumbered != 3 {
		t.Fatalf("unexpected source room counts: %d / %d / %d", len(records), numbered, unnumbered)
	}
	got, err := projectMap(site, records)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("projection differs from source geometry: %v", err)
	}
	for i, count := range []int{39, 50, 57, 33, 29} {
		if len(got.Floors[i].Rooms) != count {
			t.Errorf("floor %d: want %d contours", i+1, count)
		}
	}
	for _, record := range records {
		if record.Room.RoomNumber == "" && strings.Contains(record.Room.Name, "ректора") {
			duplicate := &pb.RoomRecord{Room: &pb.Room{
				Id: "other", SiteId: site.Id, Floor: record.Room.Floor, Name: "ПРИЁМНАЯ РЕКТОРА",
			}}
			got, err := projectMap(site, append(records, duplicate))
			if err != nil || len(got.Floors[1].Rooms) != 49 {
				t.Fatalf("ambiguous unnumbered room should be omitted: %v", err)
			}
			break
		}
	}
}
