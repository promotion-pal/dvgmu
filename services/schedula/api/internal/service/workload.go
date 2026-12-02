package service

import (
	"context"
	"errors"
	"maps"
	"regexp"
	"slices"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	rpc "fesmu/contract/schedula/service"
)

var workloadUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func AcademicDurations() []int32 {
	return []int32{45, 100, 145, 185, 255}
}

func (s *Service) Workload(ctx context.Context, req *rpc.WorkloadFetchRequest) ([]*rpc.WorkloadItem, error) {
	if req.TermId == "" {
		return nil, invalid("выберите семестр")
	}
	if lecture := req.Lecture; lecture != nil {
		if lecture.SubjectId == "" || lecture.InstructorId == "" {
			return nil, invalid("выберите дисциплину и лектора")
		}
		on, err := date(lecture.Date)
		if err != nil {
			return nil, err
		}
		activeOn := &on
		if lecture.IncludeAllPeriods {
			activeOn = nil
		}
		rows, err := s.store.LectureWorkload(ctx, req.TermId, lecture.SubjectId, lecture.InstructorId, activeOn)
		if err != nil || len(rows) == 0 {
			return nil, err
		}
		return s.lectureAttendance(ctx, rows, on)
	}
	rows, err := s.store.Workload(ctx, req.TermId)
	if err != nil {
		return nil, err
	}
	items := make([]*rpc.WorkloadItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, workloadProto(row))
	}
	return items, nil
}

func (s *Service) lectureAttendance(ctx context.Context, rows []models.WorkloadItem, on time.Time) ([]*rpc.WorkloadItem, error) {
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	subgroupGroups := make(map[string]bool)
	for _, row := range rows {
		for _, a := range row.Audiences {
			if a.Subgroup != "" {
				subgroupGroups[a.Group] = true
			}
		}
	}
	subgroups := make(map[[2]string]int32)
	if len(subgroupGroups) > 0 {
		memberships, err := s.store.SubgroupMembershipsInRange(ctx, slices.Collect(maps.Keys(subgroupGroups)), on, on)
		if err != nil {
			return nil, err
		}
		for _, m := range memberships {
			subgroups[[2]string{m.Group, m.Subgroup}]++
		}
	}
	items := make([]*rpc.WorkloadItem, 0, len(rows))
	for _, row := range rows {
		item := workloadProto(row)
		unknown := false
		for i := range row.Audiences {
			count := audienceAttendance(row.Audiences[i:i+1], groups, subgroups)
			item.AudienceAttendance = append(item.AudienceAttendance, count)
			item.ExpectedAttendance += count
			unknown = unknown || count == 0
		}
		if unknown {
			item.ExpectedAttendance = 0
		}
		items = append(items, item)
	}
	return items, nil
}

func (s *Service) SaveWorkload(ctx context.Context, in *rpc.WorkloadItem) (*rpc.WorkloadItem, error) {
	durations := AcademicDurations()
	if in.GetPlannedHours() <= 0 || in.GetHoursPerClass() < 1 || int(in.HoursPerClass) > len(durations) {
		return nil, invalid("укажите положительный план и от 1 до 5 академических часов за занятие")
	}
	if in.InstructorId == "" {
		return nil, invalid("выберите преподавателя")
	}
	if in.Id != "" && !validID(in.Id) && !workloadUUID.MatchString(in.Id) {
		return nil, invalid("некорректный идентификатор позиции нагрузки")
	}
	if in.Revision < 0 || in.Revision > 0 && in.Id == "" {
		return nil, invalid("проверьте номер версии позиции нагрузки")
	}
	from, to, err := dateRange(in.DateFrom, in.DateTo, 370)
	if err != nil {
		return nil, err
	}
	var row models.WorkloadItem
	err = s.store.Write(ctx, func(tx *storage.Storage) error {
		c, err := loadCatalog(ctx, tx, false)
		if err != nil {
			return err
		}
		event, err := c.event(&pb.EventInput{
			TermId: in.TermId, SubjectId: in.SubjectId, Type: in.Type, InstructorId: in.InstructorId,
			Audiences: in.Audiences, DurationMinutes: durations[in.HoursPerClass-1], Equipment: in.Equipment,
		})
		if err != nil {
			return err
		}
		term := c.terms[event.TermID]
		if from.Before(term.DateFrom) || to.After(term.DateTo) {
			return invalid("период нагрузки выходит за границы семестра")
		}
		for i, a := range event.Audiences {
			for _, other := range event.Audiences[:i] {
				if audiencesOverlap(a, other) {
					return invalid("укажите либо всю группу, либо её отдельные подгруппы")
				}
			}
		}
		row = models.WorkloadItem{
			ID: in.Id, Revision: in.Revision + 1, TermID: event.TermID, SubjectID: event.SubjectID,
			Type: event.Type, InstructorID: event.InstructorID, Audiences: event.Audiences, Equipment: event.Equipment,
			DateFrom: from, DateTo: to, PlannedHours: in.PlannedHours, HoursPerClass: in.HoursPerClass,
			DurationMinutes: event.DurationMinutes,
		}
		if row.ID == "" {
			row.ID = newID()
		}
		if in.Revision > 0 {
			current, err := tx.WorkloadByID(ctx, row.ID)
			if err != nil {
				return err
			}
			if current.CoursePlanID != nil {
				return invalid("измените наследуемую нагрузку в учебном плане курса")
			}
			row.DraftHours, row.PublishedHours = current.DraftHours, current.PublishedHours
			if row.PlannedHours < row.DraftHours+row.PublishedHours {
				return invalid("план меньше уже размещённой нагрузки")
			}
		}
		saved, err := tx.SaveWorkload(ctx, &row)
		if err != nil {
			return err
		}
		if !saved && in.Revision == 0 {
			existing, err := tx.WorkloadByID(ctx, row.ID)
			if err != nil {
				return err
			}
			row.DraftHours, row.PublishedHours = existing.DraftHours, existing.PublishedHours
			if proto.Equal(workloadProto(existing), workloadProto(row)) {
				return nil
			}
		}
		if !saved {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("позиция нагрузки изменилась, откройте её заново"))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return workloadProto(row), nil
}

func workloadProto(row models.WorkloadItem) *rpc.WorkloadItem {
	item := &rpc.WorkloadItem{
		Id: row.ID, Revision: row.Revision, TermId: row.TermID, SubjectId: row.SubjectID,
		Type: row.Type, InstructorId: row.InstructorID, Equipment: row.Equipment,
		DateFrom: row.DateFrom.Format(time.DateOnly), DateTo: row.DateTo.Format(time.DateOnly),
		DraftHours: row.DraftHours, PublishedHours: row.PublishedHours,
		PlannedHours: row.PlannedHours, HoursPerClass: row.HoursPerClass, DurationMinutes: row.DurationMinutes,
	}
	if row.CoursePlanID != nil {
		item.CoursePlanId = *row.CoursePlanID
		item.FacultyName = row.FacultyName
		item.Senior = curriculum.IsSenior(row.Audiences[0].Course, row.SeniorFrom)
	}
	for _, a := range row.Audiences {
		item.Audiences = append(item.Audiences, &pb.Audience{Group: a.Group, Subgroup: a.Subgroup, Course: a.Course})
	}
	return item
}

func (s *Service) EventWorkload(ctx context.Context, id string) (*rpc.EventWorkload, error) {
	if _, err := eventByID(ctx, s.store, id); err != nil {
		return nil, err
	}
	return eventWorkload(ctx, s.store, id)
}

func eventWorkload(ctx context.Context, store *storage.Storage, id string) (*rpc.EventWorkload, error) {
	placement, err := store.PlacementByEvent(ctx, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := store.WorkloadsForEvent(ctx, id)
	if err != nil {
		return nil, err
	}
	result := &rpc.EventWorkload{PlacementHours: placement.Hours}
	for _, row := range rows {
		item := workloadProto(row)
		result.Items = append(result.Items, item)
		if row.ID == placement.WorkloadID {
			result.Item = item
			result.RemainingHours = row.PlannedHours - row.DraftHours - row.PublishedHours
		}
	}
	return result, nil
}

func withinWorkloadPeriods(date time.Time, items []models.WorkloadItem) bool {
	for _, item := range items {
		if date.Before(item.DateFrom) || date.After(item.DateTo) {
			return false
		}
	}
	return true
}
