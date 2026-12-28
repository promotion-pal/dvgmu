package grpc_test

import (
	"slices"
	"testing"

	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestMoveWithinTeachingDay(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	const day = "2026-12-08"
	const move = enums.ChangeType_CHANGE_TYPE_MOVE
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Rooms: []*pb.Room{{Id: "all-day", Name: "103", Site: &pb.Site{Id: "site"}, Capacity: 40, ClosesAt: 1440}},
	}}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	details := &pb.EventInput{
		TermId: item.TermId, SubjectId: item.SubjectId, Audiences: item.Audiences, Type: enums.EventType_EVENT_TYPE_CLASS,
		InstructorId: "teacher", RoomId: "a", Date: "2026-12-07", StartMinute: new(int32(540)), DurationMinutes: 100,
	}
	saved, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: details}, as("scheduler")))
	if err != nil || len(saved.Msg.Events) != 1 {
		t.Fatalf("save: %v, %v", saved, err)
	}
	e := saved.Msg.Events[0]
	published, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: e.Id, Revision: e.Revision}, as("publisher")))
	if err != nil || len(published.Msg.Events) != 1 {
		t.Fatalf("publish: %v, %v", published, err)
	}
	e = published.Msg.Events[0]
	for _, role := range []string{"teacher", "publisher"} {
		options, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
			EventId: e.Id, Type: move, DirectMove: role == "publisher", Date: day,
		}, as(role)))
		if err != nil || len(options.Msg.Slots) == 0 {
			t.Fatalf("%s options: %v, %v", role, options, err)
		}
		slots := options.Msg.Slots
		if slots[0].StartMinute != 420 || slots[len(slots)-1].StartMinute != 1220 {
			t.Fatalf("%s move range: %d..%d", role, slots[0].StartMinute, slots[len(slots)-1].StartMinute)
		}
	}
	timeIssue := func(issue *pb.Issue) bool { return issue.Type == enums.IssueType_ISSUE_TYPE_TIME }
	req := &rpc.ChangeCreateRequest{Type: move, EventId: e.Id, Revision: e.Revision, Date: day, RoomId: "all-day", Reason: "Перенос"}
	for _, start := range []int32{0, 419, 1221} {
		req.StartMinute = &start
		res, err := client.ChangeCreate(ctx, signed(req, as("teacher")))
		if err != nil || res.Msg.Change != nil || !slices.ContainsFunc(res.Msg.Issues, timeIssue) {
			t.Fatalf("request at %d: %v, %v", start, res, err)
		}
		direct, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{
			EventId: e.Id, Revision: e.Revision, Date: day, RoomId: req.RoomId, StartMinute: &start, Reason: req.Reason,
		}, as("publisher")))
		if err != nil || direct.Msg.Event != nil || !slices.ContainsFunc(direct.Msg.Issues, timeIssue) {
			t.Fatalf("direct move at %d: %v, %v", start, direct, err)
		}
	}
	req.StartMinute = new(int32(1220))
	res, err := client.ChangeCreate(ctx, signed(req, as("teacher")))
	if err != nil || res.Msg.Change == nil {
		t.Fatalf("request ending at 22:00: %v, %v", res, err)
	}
	ch := res.Msg.Change
	if err := db.Exec("UPDATE changes SET after = jsonb_set(after, '{StartMinute}', '0') WHERE id = ?", ch.Id).Error; err != nil {
		t.Fatal(err)
	}
	decision, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{
		Id: ch.Id, ReviewStep: ch.ReviewStep, Approve: true,
	}, as("kafedra-reviewer")))
	if err != nil || decision.Msg.Change != nil || !slices.ContainsFunc(decision.Msg.Issues, timeIssue) {
		t.Fatalf("legacy midnight request: %v, %v", decision, err)
	}
}
