package storage

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/facilities/service"
	"fesmu/contract/facilities/service/serviceconnect"
)

type inventoryRoomServer struct {
	serviceconnect.UnimplementedRoomServiceHandler
	t *testing.T
}

func (s inventoryRoomServer) SiteFetch(_ context.Context, req *connect.Request[pb.SiteFetchRequest]) (*connect.Response[pb.SiteFetchResponse], error) {
	in := req.Msg
	if req.Header().Get("Authorization") != "Bearer test" || in.Archived == nil || *in.Archived {
		s.t.Error("expected authenticated active sites request")
	}
	if len(in.SiteIds) == 1 {
		id := in.SiteIds[0]
		if id == "missing" {
			return connect.NewResponse(&pb.SiteFetchResponse{}), nil
		}
		return connect.NewResponse(&pb.SiteFetchResponse{Sites: []*pb.Site{{Id: id, Archived: id == "archived"}}}), nil
	}
	if in.AfterId == "" {
		return connect.NewResponse(&pb.SiteFetchResponse{
			Sites: []*pb.Site{{Id: "a", Name: "Корпус", Address: "ул. Первая, 1"}}, NextAfterId: "a",
		}), nil
	}
	if in.AfterId != "a" {
		s.t.Errorf("unexpected site cursor %q", in.AfterId)
	}
	return connect.NewResponse(&pb.SiteFetchResponse{Sites: []*pb.Site{
		{Id: "b", Name: "Корпус", Address: "ул. Вторая, 2"},
		{Id: "c", Name: "База", Address: "ул. Третья, 3"},
	}}), nil
}

func (s inventoryRoomServer) RoomFetch(_ context.Context, req *connect.Request[pb.RoomFetchRequest]) (*connect.Response[pb.RoomFetchResponse], error) {
	in := req.Msg
	if req.Header().Get("Authorization") != "Bearer test" || in.Archived == nil || *in.Archived || in.SiteArchived == nil || *in.SiteArchived {
		s.t.Error("expected authenticated active rooms and sites request")
	}
	a := &pb.RoomRecord{Room: &pb.Room{Id: "a-205", SiteId: "a", Floor: new(int32(2)), RoomNumber: "205"}}
	b := &pb.RoomRecord{Room: &pb.Room{Id: "b-205", SiteId: "b", Floor: new(int32(2)), RoomNumber: "205"}}
	archived := &pb.RoomRecord{Archived: true, Room: &pb.Room{Id: "archive"}}
	if len(in.RoomIds) != 0 {
		if len(in.RoomIds) != 1 || in.AfterId != "" {
			s.t.Error("expected lookup by a single ID")
		}
		switch in.RoomIds[0] {
		case "missing-site", "archived-site":
			id := in.RoomIds[0]
			record := &pb.RoomRecord{Room: &pb.Room{Id: id, SiteId: strings.TrimSuffix(id, "-site")}}
			return connect.NewResponse(&pb.RoomFetchResponse{Rooms: []*pb.RoomRecord{record}}), nil
		case "b-205":
			return connect.NewResponse(&pb.RoomFetchResponse{Rooms: []*pb.RoomRecord{b}}), nil
		case "archive":
			return connect.NewResponse(&pb.RoomFetchResponse{Rooms: []*pb.RoomRecord{archived}}), nil
		case "missing":
			return connect.NewResponse(&pb.RoomFetchResponse{}), nil
		case "error":
			return nil, connect.NewError(connect.CodeInternal, errors.New("upstream failure"))
		default:
			return connect.NewResponse(&pb.RoomFetchResponse{Rooms: []*pb.RoomRecord{a}}), nil
		}
	}
	if in.AfterId == "" {
		return connect.NewResponse(&pb.RoomFetchResponse{Rooms: []*pb.RoomRecord{a}, NextAfterId: a.Room.Id}), nil
	}
	if in.AfterId != a.Room.Id {
		s.t.Errorf("unexpected room cursor %q", in.AfterId)
	}
	return connect.NewResponse(&pb.RoomFetchResponse{Rooms: []*pb.RoomRecord{
		b, archived, {Room: &pb.Room{Id: "external", Location: "Отдельный адрес"}}, {Room: &pb.Room{Id: "c-205", SiteId: "c"}},
	}}), nil
}

func TestInventoryRooms(t *testing.T) {
	_, handler := serviceconnect.NewRoomServiceHandler(inventoryRoomServer{t: t})
	server := httptest.NewServer(handler)
	defer server.Close()
	client := NewInventoryRooms(server.URL, "test")
	ctx := t.Context()
	list, err := client.InventoryRoomFetch(ctx)
	if err != nil || len(list) != 4 || list[0].Id != "a-205" || list[0].SiteName != "Корпус · ул. Первая, 1" ||
		list[1].Id != "b-205" || list[1].SiteName != "Корпус · ул. Вторая, 2" || list[1].GetFloor() != 2 ||
		list[1].RoomNumber != "205" || list[2].SiteName != "Отдельный адрес" || list[3].SiteName != "База" {
		t.Fatalf("unexpected directory %v, %v", list, err)
	}
	for _, id := range []string{"a-205", "b-205"} {
		if err := client.ValidateRoom(ctx, id); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"", " ", " a-205", "wrong-205", "missing", "archive", "missing-site", "archived-site"} {
		if err := client.ValidateRoom(ctx, id); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("unexpected validation for %q: %v", id, err)
		}
	}
	if err := client.ValidateRoom(ctx, "error"); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Errorf("upstream failure: %v", err)
	}
	if _, err := NewInventoryRooms(server.URL, "").InventoryRoomFetch(ctx); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Errorf("missing token: %v", err)
	}
}
