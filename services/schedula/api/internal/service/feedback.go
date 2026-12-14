package service

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func (s *Service) FeedbackStatus(ctx context.Context, eventID string, actor Actor) (*rpc.FeedbackStatusFetchResponse, error) {
	result := &rpc.FeedbackStatusFetchResponse{}
	event, _, err := feedbackEvent(ctx, s.store, eventID, actor)
	if connect.CodeOf(err) == connect.CodeNotFound {
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	if !feedbackEnded(event, time.Now(), s.location) {
		return result, nil
	}
	rows, err := s.store.StudentFeedback(ctx, eventID, actor.ID)
	if err != nil {
		return nil, err
	}
	result.Available = true
	for _, row := range rows {
		result.RatingSubmitted = result.RatingSubmitted || row.Rating != 0
		result.ComplaintSubmitted = result.ComplaintSubmitted || row.ComplaintReason != 0
	}
	return result, nil
}

func (s *Service) SubmitFeedback(ctx context.Context, in *rpc.FeedbackSubmitRequest, actor Actor) error {
	row, err := feedbackInput(in)
	if err != nil {
		return err
	}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		event, groups, err := feedbackEvent(ctx, tx, row.EventID, actor)
		if err != nil {
			return err
		}
		if event.Revision != in.GetEventRevision() {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("занятие изменилось, обновите расписание"))
		}
		now := time.Now()
		if !feedbackEnded(event, now, s.location) {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("отзыв доступен после окончания занятия по расписанию"))
		}
		row.StudentID, row.Groups, row.InstructorID, row.CreatedAt = actor.ID, groups, event.InstructorID, now
		row.EventDate, row.EventTitle = *event.Date, event.Subject.Name
		row.EventStartMinute, row.EventDurationMinutes = *event.StartMinute, event.DurationMinutes
		added, err := tx.AddFeedback(ctx, &row)
		if err != nil || added {
			return err
		}
		rows, err := tx.StudentFeedback(ctx, row.EventID, actor.ID)
		if err != nil {
			return err
		}
		for _, saved := range rows {
			if saved.Rating == row.Rating && saved.ComplaintReason == row.ComplaintReason && saved.Comment == row.Comment {
				return nil
			}
		}
		return connect.NewError(connect.CodeAlreadyExists, errors.New("отзыв этого типа уже отправлен"))
	})
}

func feedbackInput(in *rpc.FeedbackSubmitRequest) (models.EventFeedback, error) {
	row := models.EventFeedback{EventID: in.GetEventId(), Comment: strings.TrimSpace(in.GetComment())}
	if utf8.RuneCountInString(row.Comment) > 2000 || strings.ContainsRune(row.Comment, 0) {
		return row, invalid("укажите комментарий длиной до 2000 символов")
	}
	if in.GetEventRevision() < 1 {
		return row, invalid("укажите версию занятия")
	}
	switch feedback := in.GetFeedback().(type) {
	case *rpc.FeedbackSubmitRequest_Rating:
		if feedback.Rating < 1 || feedback.Rating > 5 {
			return row, invalid("выберите оценку от 1 до 5")
		}
		if !in.GetLessonHeld() {
			return row, invalid("подтвердите, что занятие состоялось")
		}
		row.Rating = feedback.Rating
	case *rpc.FeedbackSubmitRequest_ComplaintReason:
		if feedback.ComplaintReason < scheduleenum.FeedbackComplaintReason_FEEDBACK_COMPLAINT_REASON_INSTRUCTOR_ABSENT ||
			feedback.ComplaintReason > scheduleenum.FeedbackComplaintReason_FEEDBACK_COMPLAINT_REASON_OTHER {
			return row, invalid("выберите причину жалобы")
		}
		row.ComplaintReason = feedback.ComplaintReason
	default:
		return row, invalid("укажите оценку или причину жалобы")
	}
	return row, nil
}

func feedbackEvent(ctx context.Context, store *storage.Storage, id string, actor Actor) (models.Event, []string, error) {
	if id == "" || len(id) > 128 {
		return models.Event{}, nil, invalid("укажите занятие")
	}
	unavailable := connect.NewError(connect.CodeNotFound, errors.New("занятие недоступно для отзыва"))
	if !actor.Student || len(actor.Groups) == 0 {
		return models.Event{}, nil, unavailable
	}
	event, err := store.Event(ctx, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return event, nil, unavailable
	}
	if err != nil {
		return event, nil, err
	}
	if event.Status != published || !event.Timed() || onSunday(event) {
		return event, nil, unavailable
	}
	memberships, err := store.SubgroupMemberships(ctx, actor.ID, actor.Groups)
	if err != nil {
		return event, nil, err
	}
	var groups []string
	for _, audience := range event.Audiences {
		if studentAt(actor, memberships, audience, event.Date) && !slices.Contains(groups, audience.Group) {
			groups = append(groups, audience.Group)
		}
	}
	if len(groups) == 0 {
		return event, nil, unavailable
	}
	holiday, err := store.FirstHoliday(ctx, []time.Time{*event.Date})
	if err != nil {
		return event, nil, err
	}
	if holiday != nil {
		return event, nil, unavailable
	}
	return event, groups, nil
}

func feedbackEnded(event models.Event, now time.Time, location *time.Location) bool {
	year, month, day := event.Date.Date()
	end := time.Date(year, month, day, 0, int(event.EndMinute()), 0, 0, location)
	return !now.Before(end)
}

func (s *Service) Feedback(ctx context.Context, in *rpc.FeedbackFetchRequest) (*rpc.FeedbackFetchResponse, error) {
	const pageSize = 30
	after := in.GetAfter()
	if after != nil && (after.GetId() <= 0 || in.Complaint != nil && *in.Complaint != after.GetComplaint()) {
		return nil, invalid("некорректная страница журнала")
	}
	rows, err := s.store.Feedback(ctx, in.Complaint, after.GetId(), after.GetComplaint(), pageSize+1)
	if err != nil {
		return nil, err
	}
	result := &rpc.FeedbackFetchResponse{}
	if len(rows) > pageSize {
		rows = rows[:pageSize]
		last := rows[len(rows)-1]
		result.Next = &rpc.FeedbackCursor{Id: last.ID, Complaint: last.ComplaintReason != 0}
	}
	for _, row := range rows {
		entry := &rpc.FeedbackEntry{
			Id: row.ID, Event: &pb.EventReference{
				Id: row.EventID, Title: row.EventTitle, Date: row.EventDate.Format(time.DateOnly),
				StartMinute: new(row.EventStartMinute), DurationMinutes: row.EventDurationMinutes,
			},
			Groups: row.Groups, Comment: row.Comment, SubmittedAt: timestamppb.New(row.CreatedAt),
		}
		if row.InstructorID != "" {
			entry.Instructor = &pb.Instructor{Id: row.InstructorID}
		}
		if row.ComplaintReason != 0 {
			entry.Feedback = &rpc.FeedbackEntry_ComplaintReason{ComplaintReason: row.ComplaintReason}
		} else {
			entry.Feedback = &rpc.FeedbackEntry_Rating{Rating: row.Rating}
		}
		result.Entries = append(result.Entries, entry)
	}
	return result, nil
}
