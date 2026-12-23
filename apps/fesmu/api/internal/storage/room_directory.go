package storage

import (
	"context"
	"errors"
	"net/http"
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
	if s.client == nil {
		return nil, roomDirectoryUnavailable()
	}
	req := connect.NewRequest(&pb.RoomFetchRequest{
		RoomIds: ids, AfterId: after, Limit: 500, Archived: new(false), SiteArchived: new(false),
	})
	req.Header().Set("Authorization", "Bearer "+s.token)
	res, err := s.client.RoomFetch(ctx, req)
	if err != nil || after != "" && res.Msg.NextAfterId == after {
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
