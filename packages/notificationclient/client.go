package notificationclient

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"connectrpc.com/connect"

	pb "fesmu/contract/notification/service"
	"fesmu/contract/notification/service/serviceconnect"
)

type Event = pb.Event
type Content = pb.Content
type DeliveryStatus = pb.DeliveryStatus

type Client struct {
	publisher serviceconnect.NotificationPublisherServiceClient
	token     string
}

func New(baseURL, token string) (*Client, error) {
	u, err := url.Parse(baseURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || strings.ContainsAny(baseURL, "?#") {
		return nil, errors.New("invalid notification service URL")
	}
	if len(token) < 16 || strings.ContainsAny(token, " \t\r\n") {
		return nil, errors.New("invalid notification service token")
	}
	httpClient := &http.Client{
		Timeout:       10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return &Client{
		publisher: serviceconnect.NewNotificationPublisherServiceClient(httpClient, baseURL),
		token:     token,
	}, nil
}

func (c *Client) Publish(ctx context.Context, event *Event) (*DeliveryStatus, error) {
	if event.GetEventId() == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("missing event_id"))
	}
	return call(ctx, c.token, event, c.publisher.Publish)
}

func (c *Client) PublishBatch(ctx context.Context, events []*Event) ([]*DeliveryStatus, error) {
	if len(events) == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("empty batch"))
	}
	for _, event := range events {
		if event.GetEventId() == "" {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("missing event_id"))
		}
	}
	result, err := call(ctx, c.token, &pb.Events{Events: events}, c.publisher.PublishBatch)
	if err != nil {
		return nil, err
	}
	return result.Results, nil
}

func (c *Client) GetDeliveryStatus(ctx context.Context, eventID string) (*DeliveryStatus, error) {
	return call(ctx, c.token, &pb.EventKey{EventId: eventID}, c.publisher.GetDeliveryStatus)
}

func (c *Client) Resolve(ctx context.Context, eventID string) (*DeliveryStatus, error) {
	return call(ctx, c.token, &pb.EventKey{EventId: eventID}, c.publisher.Resolve)
}

func call[In, Out any](ctx context.Context, token string, message *In, method func(context.Context, *connect.Request[In]) (*connect.Response[Out], error)) (*Out, error) {
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		req := connect.NewRequest(message)
		req.Header().Set("Authorization", "Bearer "+token)
		res, err := method(ctx, req)
		if err == nil {
			return res.Msg, nil
		}
		code := connect.CodeOf(err)
		if attempt == 2 || (code != connect.CodeUnavailable && code != connect.CodeDeadlineExceeded) {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(100 * time.Millisecond << attempt):
		}
	}
}
