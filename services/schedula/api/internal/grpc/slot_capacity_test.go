package grpc_test

import (
	"slices"
	"strings"
	"testing"

	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestSlotProposalRequiresKnownCapacity(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	client, as, _ := plannerFixtureWithDB(t, db, testDirectory{sharedTeaching: true})
	setCapacity := func(n int) {
		t.Helper()
		if err := db.Exec("UPDATE rooms SET capacity = ? WHERE id = 'a'", n).Error; err != nil {
			t.Fatal(err)
		}
	}
	unknown := func(issues []*pb.Issue) bool {
		return slices.ContainsFunc(issues, func(i *pb.Issue) bool {
			return i.Type == enums.IssueType_ISSUE_TYPE_CAPACITY && strings.Contains(i.Message, "вместимост")
		})
	}
	const day = "2026-12-07"
	details := &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_EXAM,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
		DurationMinutes: 90, ExpectedAttendance: 301,
	}
	find := func() *rpc.SlotsFetchResponse {
		t.Helper()
		response, err := client.SlotsFetch(ctx, signed(&rpc.SlotsFetchRequest{
			Details: details, DateFrom: day, DateTo: day, ForProposal: true,
		}, as("tester")))
		if err != nil {
			t.Fatal(err)
		}
		return response.Msg
	}
	setCapacity(0)
	if result := find(); len(result.Slots) != 0 || !unknown(result.Issues) {
		t.Fatalf("automatic selection with unknown and insufficient capacities: %v", result)
	}
	details.ExpectedAttendance = 20
	if result := find(); len(result.Slots) == 0 || len(result.Issues) != 0 ||
		slices.ContainsFunc(result.Slots, func(s *pb.Slot) bool { return s.Room.Id != "b" }) {
		t.Fatalf("expected only the room with known capacity: %v", result)
	}
	details.RoomId = "a"
	if result := find(); len(result.Slots) != 0 || !unknown(result.Issues) {
		t.Fatalf("explicit room with unknown capacity: %v", result)
	}
	details.Date, details.StartMinute = day, new(int32(510))
	req := &rpc.ChangeCreateRequest{Type: enums.ChangeType_CHANGE_TYPE_SLOT, SlotDetails: details, Reason: "Экзамен"}
	if result, err := client.ChangeCreate(ctx, signed(req, as("tester"))); err != nil || result.Msg.Change != nil || !unknown(result.Msg.Issues) {
		t.Fatalf("direct submission: %v, %v", result, err)
	}
	setCapacity(20)
	submitted, err := client.ChangeCreate(ctx, signed(req, as("tester")))
	if err != nil || submitted.Msg.Change == nil {
		t.Fatalf("submission with enough seats: %v, %v", submitted, err)
	}
	decide := func(user string, step int32) *rpc.ChangeDecideResponse {
		t.Helper()
		response, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{
			Id: submitted.Msg.Change.Id, ReviewStep: step, Approve: true,
		}, as(user)))
		if err != nil {
			t.Fatal(err)
		}
		return response.Msg
	}
	decide("kafedra-reviewer", 1)
	decide("deanery-reviewer", 2)
	setCapacity(0)
	if result := decide("reviewer", 3); result.Change != nil || !unknown(result.Issues) {
		t.Fatalf("capacity lost before final approval: %v", result)
	}
	setCapacity(20)
	if result := decide("reviewer", 3); result.GetChange().GetStatus() != enums.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("approval after capacity restored: %v", result)
	}
}
