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
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

var workloadUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func AcademicDurations() []int32 {
	return []int32{45, 100, 145, 185, 255}
}

func workloadDuration(kind scheduleenum.EventType, hours int32) int32 {
	if curriculum.IsCycle(kind) {
		return hours * 45
	}
	return AcademicDurations()[hours-1]
}

func (s *Service) Workload(ctx context.Context, req *rpc.WorkloadFetchRequest) ([]*rpc.WorkloadItem, error) {
	if req.TermId == "" {
		return nil, invalid("выберите семестр")
	}
	if lecture := req.Lecture; lecture != nil {
		if lecture.SubjectId == "" {
			return nil, invalid("выберите дисциплину")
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
	var subgroups map[[2]string]int32
	if len(subgroupGroups) > 0 {
		memberships, err := s.store.SubgroupMembershipsInRange(ctx, slices.Collect(maps.Keys(subgroupGroups)), on, on)
		if err != nil {
			return nil, err
		}
		subgroups = subgroupCountsOn(memberships, on)
	}
	items := make([]*rpc.WorkloadItem, 0, len(rows))
	for _, row := range rows {
		item := workloadProto(row)
		unknown := false
		for _, a := range row.Audiences {
			count := audienceMemberCount(a, groups, subgroups)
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
	items, err := s.SaveWorkloads(ctx, []*rpc.WorkloadItem{in})
	if err != nil {
		return nil, err
	}
	return items[0], nil
}

func (s *Service) SaveWorkloads(ctx context.Context, inputs []*rpc.WorkloadItem) ([]*rpc.WorkloadItem, error) {
	items := make([]*rpc.WorkloadItem, 0, len(inputs))
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		terms, subjects := make([]string, 0, len(inputs)), make([]string, 0, len(inputs))
		for _, in := range inputs {
			terms = append(terms, in.GetTermId())
			subjects = append(subjects, in.GetSubjectId())
		}
		references, err := tx.EventReferences(ctx, terms, subjects, nil)
		if err != nil {
			return err
		}
		c := catalogFromRows(references)
		for _, in := range inputs {
			if department := in.GetDepartmentId(); IsDepartment(department) {
				if err := bindLoadSubject(ctx, tx, c, in.GetSubjectId(), department); err != nil {
					return err
				}
			}
		}
		for _, in := range inputs {
			item, err := saveWorkload(ctx, tx, c, in)
			if err != nil {
				return err
			}
			items = append(items, item)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return items, nil
}

func bindLoadSubject(ctx context.Context, tx *storage.Storage, c catalog, id string, department int32) error {
	subject, exists := c.subjects[id]
	if !exists || department == 0 || subject.DepartmentID == department {
		return nil
	}
	if err := bindSubject(ctx, tx, id, department); err != nil {
		return err
	}
	subject.DepartmentID = department
	c.subjects[id] = subject
	return nil
}

func validateClinicalWorkload(item models.WorkloadItem) error {
	if item.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && slices.ContainsFunc(item.Audiences, func(a models.Audience) bool { return a.Subgroup == "" }) {
		return invalid("для клинического цикла укажите подгруппу каждой группы")
	}
	return nil
}

func saveWorkload(ctx context.Context, tx *storage.Storage, c catalog, in *rpc.WorkloadItem) (*rpc.WorkloadItem, error) {
	if in.GetPlannedHours() <= 0 || in.GetHoursPerClass() < 1 || int(in.HoursPerClass) > curriculum.HoursLimit(in.Type, len(AcademicDurations())) {
		return nil, invalid("укажите положительный план и допустимое число академических часов на занятие")
	}
	if (in.DepartmentId != 0 || in.InstructorId == "") && !IsDepartment(in.DepartmentId) {
		return nil, invalid("выберите кафедру для нагрузки")
	}
	if in.Id != "" && !validID(in.Id) && !workloadUUID.MatchString(in.Id) {
		return nil, invalid("некорректный идентификатор позиции нагрузки")
	}
	if in.Revision < 0 || in.Revision > 0 && in.Id == "" {
		return nil, invalid("проверьте номер версии позиции нагрузки")
	}
	event, err := c.event(&pb.EventInput{
		TermId: in.TermId, SubjectId: in.SubjectId, Type: in.Type,
		Audiences: in.Audiences, DurationMinutes: workloadDuration(in.Type, in.HoursPerClass), Equipment: in.Equipment,
	})
	if err != nil {
		return nil, err
	}
	department := in.DepartmentId
	if department == 0 {
		department = event.Subject.DepartmentID
	}
	term := c.terms[event.TermID]
	for i, a := range event.Audiences {
		for _, other := range event.Audiences[:i] {
			if audiencesOverlap(a, other) {
				return nil, invalid("укажите либо всю группу, либо её отдельные подгруппы")
			}
		}
	}
	row := models.WorkloadItem{
		ID: in.Id, Revision: in.Revision + 1, TermID: event.TermID, SubjectID: event.SubjectID,
		Type: event.Type, DepartmentID: department, InstructorID: in.InstructorId, Audiences: event.Audiences, Equipment: event.Equipment,
		DateFrom: term.DateFrom, DateTo: term.DateTo, PlannedHours: in.PlannedHours, HoursPerClass: in.HoursPerClass,
		DurationMinutes: event.DurationMinutes,
	}
	if err := validateClinicalWorkload(row); err != nil {
		return nil, err
	}
	if row.ID == "" {
		row.ID = newID()
	}
	var current models.WorkloadItem
	if in.Revision > 0 {
		current, err = tx.WorkloadByID(ctx, row.ID)
		if err != nil {
			return nil, err
		}
		if current.CoursePlanID != nil {
			return nil, invalid("измените наследуемую нагрузку в учебном плане курса")
		}
		row.DraftHours, row.PublishedHours = current.DraftHours, current.PublishedHours
		if row.PlannedHours < row.DraftHours+row.PublishedHours {
			return nil, invalid("план меньше уже размещённой нагрузки")
		}
		row.DateFrom, row.DateTo = current.DateFrom, current.DateTo
		if row.InstructorID == "" && row.SubjectID == current.SubjectID {
			row.InstructorID = current.InstructorID
		}
		if row.DraftHours+row.PublishedHours > 0 && !sameWorkloadAssignment(current, row) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("снимите размещённые занятия перед изменением назначения нагрузки"))
		}
	}
	explicitDates := in.DateFrom != "" || in.DateTo != ""
	if explicitDates {
		from, to, err := dateRange(in.DateFrom, in.DateTo, 370)
		if err != nil {
			return nil, err
		}
		row.DateFrom, row.DateTo = from, to
	}
	if row.DateFrom.Before(term.DateFrom) || row.DateTo.After(term.DateTo) {
		return nil, invalid("период нагрузки выходит за границы семестра")
	}
	if err := guardCycleWorkload(ctx, tx, current, row); err != nil {
		return nil, err
	}
	if in.Revision > 0 && (row.DateFrom.After(current.DateFrom) || row.DateTo.Before(current.DateTo)) {
		outside, err := tx.WorkloadPlacementOutside(ctx, row)
		if err != nil {
			return nil, err
		}
		if outside {
			return nil, planConflict("размещённое занятие выходит за новый период нагрузки")
		}
	}
	saved, err := tx.SaveWorkload(ctx, &row)
	if err != nil {
		return nil, err
	}
	if !saved && in.Revision == 0 {
		existing, err := tx.WorkloadByID(ctx, row.ID)
		if err != nil {
			return nil, err
		}
		row.DraftHours, row.PublishedHours = existing.DraftHours, existing.PublishedHours
		if proto.Equal(workloadProto(existing), workloadProto(row)) {
			return workloadProto(existing), nil
		}
	}
	if !saved {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("позиция нагрузки изменилась, откройте её заново"))
	}
	return workloadProto(row), nil
}

func guardCycleWorkload(ctx context.Context, tx *storage.Storage, current, next models.WorkloadItem) error {
	if !curriculum.IsCycle(current.Type) || current.PlannedHours == next.PlannedHours && current.HoursPerClass == next.HoursPerClass &&
		current.DateFrom.Equal(next.DateFrom) && current.DateTo.Equal(next.DateTo) && slices.Equal(current.Equipment, next.Equipment) {
		return nil
	}
	if exists, err := tx.CycleForWorkload(ctx, current.ID); err != nil {
		return err
	} else if exists {
		return planConflict("снимите цикл перед изменением его нагрузки")
	}
	return nil
}

func sameWorkloadAssignment(current, next models.WorkloadItem) bool {
	return current.SubjectID == next.SubjectID && current.Type == next.Type &&
		(current.DepartmentID == 0 || current.DepartmentID == next.DepartmentID) &&
		current.InstructorID == next.InstructorID && len(current.Audiences) == len(next.Audiences) &&
		!slices.ContainsFunc(next.Audiences, func(a models.Audience) bool { return !slices.Contains(current.Audiences, a) })
}

func workloadProto(row models.WorkloadItem) *rpc.WorkloadItem {
	item := &rpc.WorkloadItem{
		Id: row.ID, Revision: row.Revision, TermId: row.TermID, SubjectId: row.SubjectID,
		Type: row.Type, DepartmentId: row.DepartmentID, InstructorId: row.InstructorID, Equipment: row.Equipment,
		DateFrom: row.DateFrom.Format(time.DateOnly), DateTo: row.DateTo.Format(time.DateOnly),
		DraftHours: row.DraftHours, PublishedHours: row.PublishedHours,
		PlannedHours: row.PlannedHours, HoursPerClass: row.HoursPerClass, DurationMinutes: row.DurationMinutes,
	}
	if row.CoursePlanID != nil {
		item.CoursePlanId = *row.CoursePlanID
		item.DisciplineId = *row.DisciplineID
		item.Semester = row.Semester
		item.FacultyName = row.FacultyName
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
		if result.Item == nil || row.ID == placement.WorkloadID {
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
