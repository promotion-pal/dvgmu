package service

import (
	"context"
	"fmt"
	"slices"

	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/notification/service"
	en "fesmu/contract/schedula/enum"
)

func requestLabel(c models.Change) string {
	name := "изменение расписания"
	switch c.Type {
	case en.ChangeType_CHANGE_TYPE_MOVE:
		name = "перенос занятия"
	case en.ChangeType_CHANGE_TYPE_ROOM:
		name = "смену аудитории"
	case en.ChangeType_CHANGE_TYPE_INSTRUCTOR:
		name = "замену преподавателя"
	case en.ChangeType_CHANGE_TYPE_CANCEL:
		name = "отмену занятия"
	case slotChange:
		name = "добавление занятия"
	}
	e := c.Before
	if !e.Timed() {
		e = c.After
	}
	if e.Timed() {
		name += fmt.Sprintf(" · %s %02d:%02d", e.Date.Format("02.01.2006"), *e.StartMinute/60, *e.StartMinute%60)
	}
	return name
}

func (s *Service) reviewAlerts(ctx context.Context, directory AlertDirectory, c models.Change, key string) ([]*pb.PublishRequest, error) {
	if c.Status != pending || key != fmt.Sprintf("review:%s:%d", c.ID, c.ReviewStep) {
		return nil, nil
	}
	reviewers, err := directory.Reviewers(ctx, currentReview(c))
	if err != nil {
		return nil, err
	}
	current, err := s.store.Change(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	if current.Status != pending || current.ReviewStep != c.ReviewStep {
		return nil, nil
	}
	var alerts []*pb.PublishRequest
	for _, actor := range reviewers {
		if actor.ID == c.AuthorID || !canDecideChange(c, actor) {
			continue
		}
		target := "requests"
		if c.RequestingDepartmentID != 0 && actor.CanReviewChanges {
			target = "department-requests"
		}
		alerts = append(alerts, &pb.PublishRequest{
			RecipientUuid: actor.ID, Kind: pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE, TargetId: target,
			CurrentSlot: "На согласование поступила заявка на " + requestLabel(c), ArchiveAt: scheduleDeadline(c, s.location),
		})
	}
	return alerts, nil
}

func decisionAlert(ctx context.Context, directory AlertDirectory, c models.Change) (*pb.PublishRequest, error) {
	if c.ReviewerID == "" || c.ReviewerID == c.AuthorID {
		return nil, nil
	}
	actor, err := directory.Author(ctx, c.AuthorID)
	if err != nil || actor.ID != c.AuthorID {
		return nil, err
	}
	target := "requests"
	if dep := c.RequestingDepartmentID; dep != 0 {
		if !slices.Contains(actor.AssignmentDepartments, dep) {
			return nil, nil
		}
		target = fmt.Sprintf("transfers:%d", dep)
	} else if !actor.CanOpenChangeQueue() {
		return nil, nil
	}
	decision := "Согласована"
	if c.ReviewerID == "schedula" {
		decision = "Автоматически закрыта"
	} else if c.Status == rejected {
		decision = "Отклонена"
	}
	return &pb.PublishRequest{
		RecipientUuid: actor.ID, Kind: pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE, TargetId: target,
		CurrentSlot: decision + " ваша заявка на " + requestLabel(c),
	}, nil
}
