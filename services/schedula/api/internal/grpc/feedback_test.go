package grpc_test

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"fesmu/contract/schedula/service/serviceconnect"
)

func TestEventFeedback(t *testing.T) {
	ctx := t.Context()
	store := storage.New(testDatabase(t)(t))
	location, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		t.Fatal(err)
	}
	svc := service.New(store, location, nil)
	today, err := time.Parse(time.DateOnly, time.Now().In(location).Format(time.DateOnly))
	if err != nil {
		t.Fatal(err)
	}
	if today.Weekday() == time.Sunday {
		today = today.AddDate(0, 0, -1)
	}
	past, holiday, future := today.AddDate(0, 0, -14), today.AddDate(0, 0, -7), today.AddDate(0, 0, 7)
	site := &pb.Site{Id: "main", Name: "Корпус", Address: "Адрес"}
	if err := svc.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: past.Format(time.DateOnly), DateTo: future.Format(time.DateOnly)}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Дисциплина"}},
		Sites:    []*pb.Site{site},
		Rooms:    []*pb.Room{{Id: "room", Site: site, Name: "Аудитория", Capacity: 30, OpensAt: 480, ClosesAt: 1140}},
		Holidays: []*pb.Holiday{{Date: holiday.Format(time.DateOnly), Name: "Праздник"}},
	}); err != nil {
		t.Fatal(err)
	}
	if ok, err := store.AssignSubgroup(ctx, models.SubgroupMembership{
		StudentID: "student", Group: "301", Subgroup: "1", DateFrom: past, DateTo: past,
	}); err != nil || !ok {
		t.Fatalf("assign subgroup: %v, %v", ok, err)
	}

	const published = scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED
	for _, row := range []struct {
		id, group, subgroup string
		day                 time.Time
		status              scheduleenum.EventStatus
	}{
		{"lesson", "301", "1", past, published},
		{"other-group", "999", "", past, published},
		{"future", "301", "", future, published},
		{"holiday", "301", "", holiday, published},
		{"cancelled", "301", "", past, scheduleenum.EventStatus_EVENT_STATUS_CANCELLED},
		{"draft", "301", "", past, scheduleenum.EventStatus_EVENT_STATUS_DRAFT},
	} {
		event := models.Event{
			ID: row.id, TermID: "term", SubjectID: "subject", Type: scheduleenum.EventType_EVENT_TYPE_CLASS,
			InstructorID: "teacher", Revision: 2, Status: row.status, AuthorID: "scheduler",
			Audiences: []models.Audience{{Group: row.group, Subgroup: row.subgroup, Course: 3}},
			Date:      &row.day, StartMinute: new(int32(540)), DurationMinutes: 45, RoomID: new("room"),
		}
		if err := store.InsertEvents(ctx, []models.Event{event}); err != nil {
			t.Fatal(err)
		}
	}

	var granted atomic.Bool
	granted.Store(true)
	directory := feedbackDirectory{granted: &granted}
	mdmMux := http.NewServeMux()
	mdmMux.Handle(mdmconnect.NewUserServiceHandler(directory))
	mdmMux.Handle(mdmconnect.NewUserDirectoryServiceHandler(directory))
	mdmServer := httptest.NewServer(mdmMux)
	t.Cleanup(mdmServer.Close)
	users := mdmconnect.NewUserServiceClient(mdmServer.Client(), mdmServer.URL)
	profiles := mdmconnect.NewUserDirectoryServiceClient(mdmServer.Client(), mdmServer.URL)
	token := rand.Text()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, users, profiles, log),
		connect.WithInterceptors(grpc.Authenticate(token, users, profiles)))
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	client := serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL)
	as := func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
	status := func(user, eventID string, want *rpc.FeedbackStatusFetchResponse) {
		t.Helper()
		result, err := client.FeedbackStatusFetch(ctx, signed(&rpc.FeedbackStatusFetchRequest{EventId: eventID}, as(user)))
		if err != nil || !proto.Equal(result.Msg, want) {
			t.Fatalf("feedback status %s/%s: %v, %v, want %v", user, eventID, result, err, want)
		}
	}
	submit := func(user string, request *rpc.FeedbackSubmitRequest, code connect.Code) {
		t.Helper()
		_, err := client.FeedbackSubmit(ctx, signed(request, as(user)))
		if code == 0 && err != nil || code != 0 && connect.CodeOf(err) != code {
			t.Fatalf("feedback submit %s/%s: %v, want %v", user, request.EventId, err, code)
		}
	}

	status("student", "lesson", &rpc.FeedbackStatusFetchResponse{Available: true})
	status("student-2", "lesson", &rpc.FeedbackStatusFetchResponse{})
	complaint := &rpc.FeedbackSubmitRequest{EventId: "lesson", EventRevision: 2, Comment: "  Ждали у аудитории.  ",
		Feedback: &rpc.FeedbackSubmitRequest_ComplaintReason{ComplaintReason: scheduleenum.FeedbackComplaintReason_FEEDBACK_COMPLAINT_REASON_INSTRUCTOR_ABSENT}}
	rating := &rpc.FeedbackSubmitRequest{EventId: "lesson", EventRevision: 2, LessonHeld: true,
		Feedback: &rpc.FeedbackSubmitRequest_Rating{Rating: 4}}
	for _, request := range []*rpc.FeedbackSubmitRequest{complaint, rating} {
		submit("teacher", request, connect.CodePermissionDenied)
		submit("feedback-reader", request, connect.CodePermissionDenied)
		submit("student-2", request, connect.CodeNotFound)
		for _, id := range []string{"other-group", "holiday", "cancelled", "draft", "future"} {
			status("student", id, &rpc.FeedbackStatusFetchResponse{})
			in := proto.CloneOf(request)
			in.EventId = id
			code := connect.CodeNotFound
			if id == "future" {
				code = connect.CodeFailedPrecondition
			}
			submit("student", in, code)
		}
	}
	old := proto.CloneOf(rating)
	old.EventRevision--
	submit("student", old, connect.CodeFailedPrecondition)
	unconfirmed := proto.CloneOf(rating)
	unconfirmed.LessonHeld = false
	submit("student", unconfirmed, connect.CodeInvalidArgument)
	badRating := proto.CloneOf(rating)
	badRating.Feedback = &rpc.FeedbackSubmitRequest_Rating{Rating: 6}
	submit("student", badRating, connect.CodeInvalidArgument)
	badReason := proto.CloneOf(complaint)
	badReason.Feedback = &rpc.FeedbackSubmitRequest_ComplaintReason{ComplaintReason: 99}
	submit("student", badReason, connect.CodeInvalidArgument)
	long := proto.CloneOf(complaint)
	long.Comment = strings.Repeat("я", 2001)
	submit("student", long, connect.CodeInvalidArgument)
	submit("student", complaint, 0)
	submit("student", rating, 0)
	submit("student", complaint, 0)
	duplicate := proto.CloneOf(complaint)
	duplicate.Comment = "Другая жалоба"
	submit("student", duplicate, connect.CodeAlreadyExists)
	status("student", "lesson", &rpc.FeedbackStatusFetchResponse{Available: true, RatingSubmitted: true, ComplaintSubmitted: true})

	fetch := func(user string, request *rpc.FeedbackFetchRequest) *rpc.FeedbackFetchResponse {
		t.Helper()
		result, err := client.FeedbackFetch(ctx, signed(request, as(user)))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg
	}
	for _, user := range []string{"student", "teacher", "reviewer", "scheduler", "legacy-editor"} {
		if _, err := client.FeedbackFetch(ctx, signed(&rpc.FeedbackFetchRequest{}, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("journal access for %s: %v", user, err)
		}
	}
	if _, err := client.FeedbackFetch(ctx, signed(&rpc.FeedbackFetchRequest{}, as(""))); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("journal without a user: %v", err)
	}
	for _, user := range []string{"feedback-reader", "admin"} {
		journal := fetch(user, &rpc.FeedbackFetchRequest{})
		if len(journal.Entries) != 2 || journal.Next != nil {
			t.Fatalf("%s journal: %v", user, journal)
		}
		report, score := journal.Entries[0], journal.Entries[1]
		if report.GetComplaintReason() != complaint.GetComplaintReason() || report.Comment != "Ждали у аудитории." ||
			report.Event.Date != past.Format(time.DateOnly) || report.Event.Title != "Дисциплина" ||
			len(report.Groups) != 1 || report.Groups[0] != "301" || report.Instructor.Name != "Иванов Михаил" ||
			score.GetRating() != 4 || score.Comment != "" {
			t.Fatalf("journal priority or context: %v", journal)
		}
	}
	if _, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{CapabilitiesOnly: true}, as("feedback-reader"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("journal permission also opened the schedule: %v", err)
	}
	granted.Store(false)
	if _, err := client.FeedbackFetch(ctx, signed(&rpc.FeedbackFetchRequest{}, as("feedback-reader"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("revoked journal access: %v", err)
	}
	for i := range 30 {
		added, err := store.AddFeedback(ctx, &models.EventFeedback{
			EventID: "lesson", StudentID: fmt.Sprintf("other-%d", i), EventDate: past, EventTitle: "Дисциплина",
			EventStartMinute: 540, EventDurationMinutes: 45, Groups: []string{"301"}, Rating: 5,
		})
		if err != nil || !added {
			t.Fatalf("insert feedback: %v, %v", added, err)
		}
	}
	page := fetch("admin", &rpc.FeedbackFetchRequest{})
	if len(page.Entries) != 30 || page.Next == nil || page.Entries[0].GetComplaintReason() == 0 {
		t.Fatalf("first journal page: %v", page)
	}
	next := fetch("admin", &rpc.FeedbackFetchRequest{After: page.Next})
	if len(next.Entries) != 2 || next.Next != nil || next.Entries[0].Id >= page.Next.Id {
		t.Fatalf("next journal page: %v", next)
	}
	onlyReports := fetch("admin", &rpc.FeedbackFetchRequest{Complaint: new(true)})
	if len(onlyReports.Entries) != 1 || onlyReports.Entries[0].GetComplaintReason() == 0 {
		t.Fatalf("complaints filter: %v", onlyReports)
	}
	onlyRatings := fetch("admin", &rpc.FeedbackFetchRequest{Complaint: new(false)})
	if len(onlyRatings.Entries) != 30 || onlyRatings.Entries[0].GetRating() == 0 {
		t.Fatalf("ratings filter: %v", onlyRatings)
	}
}

type feedbackDirectory struct {
	testDirectory
	granted *atomic.Bool
}

func (d feedbackDirectory) UserFetchByUUID(ctx context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	response, err := d.testDirectory.UserFetchByUUID(ctx, req)
	if req.Msg.Uuid == "feedback-reader" {
		response.Msg.User.Roles = []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_STAFF}
		if d.granted.Load() {
			response.Msg.EffectivePermissions = []string{"schedule_feedback.fetch"}
		}
	}
	return response, err
}
