package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/storage"
	rpc "fesmu/contract/schedula/service"
)

func visibilityScope(ctx context.Context, store *storage.Storage, id string, semester int32) error {
	term, err := store.Term(ctx, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return invalid("выберите учебный период")
	}
	if err != nil {
		return err
	}
	if term.AcademicYear == 0 && semester != 0 || term.AcademicYear != 0 && (semester < 1 || semester > 2) {
		return invalid("выберите семестр учебного года")
	}
	return nil
}

func (s *Service) UnassignedVisibility(ctx context.Context, in *rpc.UnassignedVisibilityFetchRequest, actor Actor) (*rpc.UnassignedVisibilityFetchResponse, error) {
	if !actor.CanEdit || !actor.CanPublish {
		return nil, denied()
	}
	if err := visibilityScope(ctx, s.store, in.TermId, in.Semester); err != nil {
		return nil, err
	}
	rows, err := s.store.UnassignedInSemester(ctx, in.TermId, in.Semester)
	if err != nil {
		return nil, err
	}
	out := &rpc.UnassignedVisibilityFetchResponse{}
	for _, row := range rows {
		out.Rows = append(out.Rows, &rpc.UnassignedVisibilityRow{
			EventId: row.EventID, Revision: row.Revision, Date: row.Date.Format(time.DateOnly), StartMinute: row.StartMinute,
			Type: row.Type, SubjectName: row.SubjectName, Group: row.GroupName, SubgroupLabel: row.SubgroupLabel,
			Course: row.Course, FacultyName: row.FacultyName, Visible: row.Visible,
		})
	}
	return out, nil
}

func (s *Service) UpdateUnassignedVisibility(ctx context.Context, in *rpc.UnassignedVisibilityUpdateRequest, actor Actor) (*rpc.UnassignedVisibilityUpdateResponse, error) {
	if !actor.CanEdit || !actor.CanPublish {
		return nil, denied()
	}
	if len(in.Changes) == 0 {
		return nil, invalid("выберите занятия")
	}
	changes := make([]storage.VisibilityChange, 0, len(in.Changes))
	seen := make(map[[2]string]bool, len(in.Changes))
	for _, c := range in.Changes {
		key := [2]string{c.GetEventId(), c.GetGroup()}
		if key[0] == "" || strings.TrimSpace(key[1]) == "" || c.GetRevision() < 1 || seen[key] {
			return nil, invalid("укажите каждое занятие группы один раз и проверьте ревизию")
		}
		seen[key] = true
		changes = append(changes, storage.VisibilityChange{EventID: c.EventId, GroupName: c.Group, Revision: c.Revision, Visible: c.Visible})
	}
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		if err := visibilityScope(ctx, tx, in.TermId, in.Semester); err != nil {
			return err
		}
		ok, err := tx.SetUnassignedVisibility(ctx, in.TermId, in.Semester, changes)
		if err != nil {
			return err
		}
		if !ok {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("состав занятий изменился, откройте окно заново"))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &rpc.UnassignedVisibilityUpdateResponse{Updated: int32(len(changes))}, nil
}
