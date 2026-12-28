package facilities

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/facilities/service"
	"fesmu/contract/facilities/service/serviceconnect"
)

type Client struct {
	rooms serviceconnect.RoomServiceClient
	token string
}

// NewClient connects to the Facilities service with its read-only service token.
func NewClient(baseURL, readToken string) (*Client, error) {
	endpoint, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || endpoint.Hostname() == "" || endpoint.User != nil ||
		(endpoint.Scheme != "http" && endpoint.Scheme != "https") || endpoint.RawQuery != "" ||
		endpoint.ForceQuery || endpoint.Fragment != "" {
		return nil, fmt.Errorf("facilities URL must be an HTTP or HTTPS service endpoint")
	}
	readToken = strings.TrimSpace(readToken)
	if readToken == "" {
		return nil, fmt.Errorf("facilities read token is required")
	}
	httpClient := &http.Client{
		Timeout: 5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return &Client{
		rooms: serviceconnect.NewRoomServiceClient(httpClient, endpoint.String()),
		token: readToken,
	}, nil
}

// ListRooms returns one page of rooms in the active facilities catalog.
func (c *Client) ListRooms(ctx context.Context, afterID string, limit int32) (*pb.RoomFetchResponse, error) {
	return c.listActiveRooms(ctx, &pb.RoomFetchRequest{AfterId: afterID, Limit: limit})
}

// FindActiveRooms looks up a bounded selection, excluding archived rooms and sites.
func (c *Client) FindActiveRooms(ctx context.Context, ids []string) ([]*pb.RoomRecord, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	page, err := c.listActiveRooms(ctx, &pb.RoomFetchRequest{RoomIds: ids, Limit: int32(len(ids))})
	if err != nil {
		return nil, err
	}
	return page.Rooms, nil
}

func (c *Client) listActiveRooms(ctx context.Context, filter *pb.RoomFetchRequest) (*pb.RoomFetchResponse, error) {
	archived := false
	filter.Archived, filter.SiteArchived = &archived, &archived
	req := connect.NewRequest(filter)
	req.Header().Set("Authorization", "Bearer "+c.token)
	res, err := c.rooms.RoomFetch(ctx, req)
	if err != nil {
		return nil, err
	}
	// A site-backed room normally has no free-text location. Resolve the
	// names in one batch per page so identical numbers remain distinguishable.
	sites := make(map[string]string)
	var ids []string
	for _, record := range res.Msg.Rooms {
		id := record.GetRoom().GetSiteId()
		if _, ok := sites[id]; id != "" && !ok {
			sites[id] = id
			ids = append(ids, id)
		}
	}
	if len(ids) > 0 {
		lookup := connect.NewRequest(&pb.SiteFetchRequest{SiteIds: ids, Limit: int32(len(ids)), Archived: &archived})
		lookup.Header().Set("Authorization", "Bearer "+c.token)
		// Missing site labels must not block an otherwise valid room lookup.
		if page, err := c.rooms.SiteFetch(ctx, lookup); err == nil {
			for _, site := range page.Msg.Sites {
				sites[site.Id] = site.Name
			}
		}
	}
	for _, record := range res.Msg.Rooms {
		room := record.GetRoom()
		if room == nil {
			continue
		}
		var parts []string
		if site := sites[room.SiteId]; site != "" {
			parts = append(parts, site)
		}
		if room.Location != "" {
			parts = append(parts, room.Location)
		}
		if room.Floor != nil {
			parts = append(parts, fmt.Sprintf("этаж %d", room.GetFloor()))
		}
		if room.RoomNumber != "" && !strings.Contains(room.Name, room.RoomNumber) {
			parts = append(parts, "№ "+room.RoomNumber)
		}
		room.Location = strings.Join(parts, " · ")
	}
	return res.Msg, nil
}

// GetRoom returns the room record, including whether it has since been archived.
func (c *Client) GetRoom(ctx context.Context, id string) (*pb.RoomRecord, error) {
	req := connect.NewRequest(&pb.RoomByIDRequest{Id: id})
	req.Header().Set("Authorization", "Bearer "+c.token)
	res, err := c.rooms.RoomByID(ctx, req)
	if err != nil {
		return nil, err
	}
	return res.Msg, nil
}
