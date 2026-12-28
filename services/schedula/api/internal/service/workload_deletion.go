package service

import (
	"context"
	"errors"
	"slices"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func (s *Service) DeleteCoursePlan(ctx context.Context, in *rpc.CoursePlanDeleteRequest, actor Actor) error {
	if !named(in.GetPlanId(), in.GetPlanId()) || in.GetRevision() < 1 {
		return invalid("укажите учебный план и его ревизию")
	}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		plan, err := tx.CoursePlanForDeletion(ctx, in.PlanId)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return connect.NewError(connect.CodeNotFound, errors.New("учебный план не найден"))
		}
		if err != nil {
			return err
		}
		if plan.Revision != in.Revision {
			return planConflict("учебный план изменился, откройте его заново")
		}
		if plan.DeletedAt.Valid {
			return nil
		}
		ids, err := tx.PlanWorkloadIDs(ctx, plan.ID)
		if err != nil {
			return err
		}
		if err := unplaceDeletedWorkloads(ctx, tx, ids, actor, "Учебный план удалён"); err != nil {
			return err
		}
		return tx.DeleteCoursePlan(ctx, plan.ID)
	})
}

func (s *Service) DeleteWorkload(ctx context.Context, in *rpc.WorkloadDeleteRequest, actor Actor) error {
	id := in.GetItemId()
	if !validID(id) && !workloadUUID.MatchString(id) || in.GetRevision() < 1 {
		return invalid("укажите позицию нагрузки и её ревизию")
	}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		item, err := tx.WorkloadForDeletion(ctx, id)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return connect.NewError(connect.CodeNotFound, errors.New("позиция нагрузки не найдена"))
		}
		if err != nil {
			return err
		}
		if item.CoursePlanID != nil {
			return invalid("измените наследуемую нагрузку в учебном плане курса")
		}
		if item.Revision != in.Revision {
			return planConflict("позиция нагрузки изменилась, откройте её заново")
		}
		if item.DeletedAt.Valid {
			return nil
		}
		if err := unplaceDeletedWorkloads(ctx, tx, []string{id}, actor, "Позиция нагрузки удалена"); err != nil {
			return err
		}
		return tx.DeleteWorkload(ctx, id)
	})
}

func unplaceDeletedWorkloads(ctx context.Context, tx *storage.Storage, ids []string, actor Actor, reason string) error {
	if len(ids) == 0 {
		return nil
	}
	cycles, err := tx.CycleIDsForWorkloads(ctx, ids)
	if err != nil {
		return err
	}
	events, err := tx.ActiveWorkloadEvents(ctx, ids, cycles)
	if err != nil {
		return err
	}
	return unplaceEvents(ctx, tx, events, cycles, actor, reason)
}

func unplaceEvents(ctx context.Context, tx *storage.Storage, events []models.Event, cycles []string, actor Actor, reason string) error {
	if !actor.CanPublish && slices.ContainsFunc(events, func(event models.Event) bool { return event.Status == published }) {
		return connect.NewError(connect.CodePermissionDenied, errors.New("для отмены связанных опубликованных занятий требуется право публикации"))
	}
	eventIDs := make([]string, 0, len(events))
	var drafts []models.Event
	for _, event := range events {
		eventIDs = append(eventIDs, event.ID)
		if event.Status == draft {
			drafts = append(drafts, event)
			continue
		}
		after := event
		after.Status, after.ChangeType = cancelled, scheduleenum.ChangeType_CHANGE_TYPE_CANCEL
		if _, err := applyPublicationChange(ctx, tx, event, after, actor, reason); err != nil {
			return err
		}
	}
	if err := tx.RemoveDrafts(ctx, drafts); err != nil {
		return err
	}
	if len(eventIDs)+len(cycles) > 0 {
		if reason == "" {
			reason = "Занятие снято с размещения"
		}
		if err := tx.RejectChangesForRemovedEvents(ctx, eventIDs, cycles, reason); err != nil {
			return err
		}
	}
	for _, cycle := range cycles {
		if err := tx.RemoveCycle(ctx, cycle); err != nil {
			return err
		}
	}
	return nil
}
