package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func (s *Service) RemoteEvents(ctx context.Context, in *rpc.EventRemoteRequest, actor Actor) (*rpc.EventRemoteResponse, error) {
	if !actor.CanEdit && !actor.CanPublish {
		return nil, denied()
	}
	result := &rpc.EventRemoteResponse{}
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		var events []models.Event
		switch target := in.GetTarget().(type) {
		case *rpc.EventRemoteRequest_Event:
			event, err := eventByID(ctx, tx, target.Event.GetId())
			if err != nil {
				return err
			}
			if event.Status == draft && !actor.CanEdit || event.Status == published && !actor.CanPublish {
				return denied()
			}
			if event.Revision != target.Event.GetRevision() || !canGoRemote(event) {
				return connect.NewError(connect.CodeFailedPrecondition, errors.New("занятие изменилось или его нельзя перевести на дистант"))
			}
			if err := rejectUnavailableDates(ctx, tx, []models.Event{event}); err != nil {
				return err
			}
			events = append(events, event)
		case *rpc.EventRemoteRequest_Day:
			var err error
			events, result.SkippedShared, err = remoteDayEvents(ctx, tx, target.Day, actor)
			if err != nil {
				return err
			}
		default:
			return invalid("выберите занятие или дату")
		}
		if len(events) == 0 {
			return nil
		}
		room, err := tx.Room(ctx, models.RemoteRoomID)
		if err != nil {
			return err
		}
		for _, before := range events {
			after := before
			after.Allocations = nil
			after.RoomID, after.Room = &room.ID, room
			if before.Status == published {
				after.ChangeType = scheduleenum.ChangeType_CHANGE_TYPE_REMOTE
				if _, err := applyPublicationChange(ctx, tx, before, after, actor, "Перевод на дистанционное обучение"); err != nil {
					return err
				}
			} else {
				after.Revision++
				after.UpdatedAt = time.Now()
				if err := tx.UpdateEvent(ctx, &after); err != nil {
					return err
				}
			}
		}
		result.Updated = int32(len(events))
		return nil
	})
	return result, err
}

func canGoRemote(event models.Event) bool {
	return !event.IsMakeup() && !event.LectureHallAssigned && event.CycleID == nil && (event.Status == draft && event.DepartmentID == 0 || event.Status == published) && event.Timed() && event.RoomID != nil && !event.Room.Remote()
}

func remoteDayEvents(ctx context.Context, tx *storage.Storage, in *rpc.RemoteDay, actor Actor) ([]models.Event, int32, error) {
	day, err := date(in.GetDate())
	if err != nil {
		return nil, 0, err
	}
	if in.AllGroups == (len(in.Groups) > 0) {
		return nil, 0, invalid("выберите все группы или укажите список групп")
	}
	groups := make(map[string]bool, len(in.Groups))
	for _, raw := range in.Groups {
		group := strings.TrimSpace(raw)
		if group == "" || len(group) > 128 {
			return nil, 0, invalid("укажите корректные группы")
		}
		groups[group] = true
	}
	start, end := int32(0), int32(1440)
	if in.StartMinute != nil || in.EndMinute != nil {
		start, end = in.GetStartMinute(), in.GetEndMinute()
		if in.StartMinute == nil || in.EndMinute == nil || start < 0 || start >= end || end > 1440 {
			return nil, 0, invalid("укажите начало и конец интервала в пределах одного дня")
		}
	}
	if err := rejectUnavailableDates(ctx, tx, []models.Event{{Date: &day}}); err != nil {
		return nil, 0, err
	}
	occupied, err := tx.OccupiedEvents(ctx, []time.Time{day}, actor.CanEdit)
	if err != nil {
		return nil, 0, err
	}
	var selected []models.Event
	var skippedShared int32
	for _, event := range occupied {
		if !canGoRemote(event) || event.Status == published && !actor.CanPublish ||
			!intersects(start, end, *event.StartMinute, event.EndMinute()) {
			continue
		}
		if in.AllGroups {
			selected = append(selected, event)
			continue
		}
		matches := 0
		for _, audience := range event.Audiences {
			if groups[audience.Group] {
				matches++
			}
		}
		if matches == len(event.Audiences) {
			selected = append(selected, event)
		} else if matches > 0 {
			skippedShared++
		}
	}
	return selected, skippedShared, nil
}
