package inbox

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
	"google.golang.org/protobuf/types/known/structpb"
)

const settingsPath = "/" + rpc.InboxServiceName + "/ChannelSettings"

type Module struct {
	settings *connect.Client[structpb.Struct, structpb.Struct]
	client   rpc.InboxServiceClient
	token    string
}

func New(url, token string, guard *auth.Interceptor) *Module {
	m := &Module{token: token}
	if guard != nil {
		guard.Access[rpc.InboxServiceName] = nil
		if url != "" && token != "" {
			m.settings = connect.NewClient[structpb.Struct, structpb.Struct](
				&http.Client{Timeout: 40 * time.Second}, strings.TrimRight(url, "/")+settingsPath)
			m.client = rpc.NewInboxServiceClient(&http.Client{Timeout: 5 * time.Second}, url)
		}
	}
	return m
}

func (m *Module) Mount(mux *http.ServeMux, opts ...connect.HandlerOption) []string {
	options := append([]connect.HandlerOption{connect.WithReadMaxBytes(4096)}, opts...)
	settings := connect.NewUnaryHandler(settingsPath, m.channelSettings, options...)
	mux.Handle(settingsPath, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		slog.Info("ChannelSettings received")
		settings.ServeHTTP(w, r)
	}))
	path, h := rpc.NewInboxServiceHandler(m, opts...)
	mux.Handle(path, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		h.ServeHTTP(w, r)
	}))
	return []string{rpc.InboxServiceName}
}

// Rebuild requests to prevent forwarding browser cookies or spoofed identity
// headers. There is deliberately no route for the publisher.
func forward[I, O any](ctx context.Context, m *Module, in *connect.Request[I], call func(rpc.InboxServiceClient, context.Context, *connect.Request[I]) (*connect.Response[O], error)) (*connect.Response[O], error) {
	u, ok := auth.UserFromContext(ctx)
	if !ok || u == nil || u.UUID == "" {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется вход"))
	}
	if m.client == nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("уведомления недоступны"))
	}
	req := connect.NewRequest(in.Msg)
	req.Header().Set("Authorization", "Bearer "+m.token)
	req.Header().Set("X-Inbox-User", u.UUID)
	res, err := call(m.client, ctx, req)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(res.Msg), nil
}

func (m *Module) InboxFetch(ctx context.Context, in *connect.Request[pb.InboxFetchRequest]) (*connect.Response[pb.InboxPage], error) {
	return forward(ctx, m, in, rpc.InboxServiceClient.InboxFetch)
}

func (m *Module) UnreadFetch(ctx context.Context, in *connect.Request[pb.UnreadRequest]) (*connect.Response[pb.UnreadCount], error) {
	return forward(ctx, m, in, rpc.InboxServiceClient.UnreadFetch)
}

func (m *Module) MarkRead(ctx context.Context, in *connect.Request[pb.MarkReadRequest]) (*connect.Response[pb.UnreadCount], error) {
	return forward(ctx, m, in, rpc.InboxServiceClient.MarkRead)
}

func (m *Module) MarkAllRead(ctx context.Context, in *connect.Request[pb.MarkAllReadRequest]) (*connect.Response[pb.UnreadCount], error) {
	return forward(ctx, m, in, rpc.InboxServiceClient.MarkAllRead)
}

func (m *Module) channelSettings(ctx context.Context, in *connect.Request[structpb.Struct]) (*connect.Response[structpb.Struct], error) {
	started := time.Now()
	res, err := forward(ctx, m, in, func(_ rpc.InboxServiceClient, ctx context.Context, req *connect.Request[structpb.Struct]) (*connect.Response[structpb.Struct], error) {
		return m.settings.CallUnary(ctx, req)
	})
	status := "ok"
	if err != nil {
		status = connect.CodeOf(err).String()
	}
	slog.Info("ChannelSettings upstream", "status", status, "ms", time.Since(started).Milliseconds())
	return res, err
}
