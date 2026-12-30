package storage

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/facilities/service"
	"fesmu/contract/facilities/service/serviceconnect"
)

type roomDirectory struct {
	client serviceconnect.RoomServiceClient
	token  string
}

func newRoomDirectory(url, token string) *roomDirectory {
	if url == "" || token == "" {
		return &roomDirectory{}
	}
	client := &http.Client{
		Timeout:       4 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return &roomDirectory{client: serviceconnect.NewRoomServiceClient(client, strings.TrimRight(url, "/")), token: token}
}

func roomDirectoryUnavailable() error {
	return connect.NewError(connect.CodeUnavailable, errors.New("реестр помещений недоступен"))
}

func (s *roomDirectory) roomPage(ctx context.Context, after string, ids ...string) (*pb.RoomFetchResponse, error) {
	return s.filteredPage(ctx, &pb.RoomFetchRequest{RoomIds: ids, AfterId: after})
}

func (s *roomDirectory) filteredPage(ctx context.Context, filter *pb.RoomFetchRequest) (*pb.RoomFetchResponse, error) {
	if s.client == nil {
		return nil, roomDirectoryUnavailable()
	}
	filter.Limit, filter.Archived, filter.SiteArchived = 500, new(false), new(false)
	req := connect.NewRequest(filter)
	req.Header().Set("Authorization", "Bearer "+s.token)
	res, err := s.client.RoomFetch(ctx, req)
	if err != nil || filter.AfterId != "" && res.Msg.NextAfterId == filter.AfterId {
		return nil, roomDirectoryUnavailable()
	}
	return res.Msg, nil
}

func (s *roomDirectory) activeSites(ctx context.Context, ids ...string) (map[string]*pb.Site, error) {
	if s.client == nil {
		return nil, roomDirectoryUnavailable()
	}
	sites := make(map[string]*pb.Site)
	for after := ""; ; {
		req := connect.NewRequest(&pb.SiteFetchRequest{SiteIds: ids, AfterId: after, Limit: 500, Archived: new(false)})
		req.Header().Set("Authorization", "Bearer "+s.token)
		res, err := s.client.SiteFetch(ctx, req)
		if err != nil || after != "" && res.Msg.NextAfterId == after {
			return nil, roomDirectoryUnavailable()
		}
		for _, site := range res.Msg.Sites {
			if !site.Archived {
				sites[site.Id] = site
			}
		}
		after = res.Msg.NextAfterId
		if after == "" {
			return sites, nil
		}
	}
}

var firstBuildingName = regexp.MustCompile(`(?i)^(учебный )?корпус *(№|no\.?)? *1( *\([^)]*\))?$`)

func FirstBuildingRooms(ctx context.Context, url, token string) (*pb.Site, []*pb.RoomRecord, error) {
	directory := newRoomDirectory(url, token)
	sites, err := directory.activeSites(ctx)
	if err != nil {
		return nil, nil, err
	}
	var building *pb.Site
	for _, site := range sites {
		if site.Clinical || !firstBuildingName.MatchString(strings.Join(strings.Fields(site.Name), " ")) {
			continue
		}
		if building != nil {
			return nil, nil, roomDirectoryUnavailable()
		}
		building = site
	}
	if building.GetId() == "" || len(building.Floors.GetNumbers()) == 0 {
		return nil, nil, roomDirectoryUnavailable()
	}
	var records []*pb.RoomRecord
	for after := ""; ; {
		page, err := directory.filteredPage(ctx, &pb.RoomFetchRequest{SiteIds: []string{building.Id}, AfterId: after})
		if err != nil {
			return nil, nil, err
		}
		records = append(records, page.Rooms...)
		after = page.NextAfterId
		if after == "" {
			return building, records, nil
		}
	}
}
