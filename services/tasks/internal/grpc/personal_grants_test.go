package grpc

import (
	"context"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
)

func TestLegacyPersonalGrantsDisabledForAdmin(t *testing.T) {
	ctx := context.Background()
	admin := func(context.Context, http.Header) error { return nil }
	directions := NewDirectionAccessController(nil, admin, nil)
	queues := NewQueueAccessController(nil, admin, nil)
	_, direction := directions.GrantDirectionAccess(ctx, connect.NewRequest(&api.GrantDirectionAccessRequest{}))
	_, view := queues.GrantQueueViewAccess(ctx, connect.NewRequest(&api.GrantQueueViewAccessRequest{}))
	_, assign := queues.GrantQueueAssignAccess(ctx, connect.NewRequest(&api.GrantQueueAssignAccessRequest{}))
	for name, err := range map[string]error{"direction": direction, "view": view, "assign": assign} {
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("%s: %v", name, err)
		}
	}
}
