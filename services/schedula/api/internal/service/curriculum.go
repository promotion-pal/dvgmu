package service

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	rpc "fesmu/contract/schedula/service"
)

func facultyProto(f curriculum.Faculty) *rpc.Faculty {
	return &rpc.Faculty{Id: f.ID, Name: f.Name, Revision: f.Revision, CycleFromCourse: f.CycleFromCourse}
}

func coursePlanProto(p curriculum.CoursePlan) *rpc.CoursePlan {
	out := &rpc.CoursePlan{
		Id: p.ID, Revision: p.Revision, TermId: p.TermID, FacultyId: p.FacultyID,
		Course: p.Course, Semester: p.Semester, Groups: p.Groups,
		DateFrom: p.DateFrom.Format(time.DateOnly), DateTo: p.DateTo.Format(time.DateOnly),
	}
	for _, d := range p.Disciplines {
		out.Disciplines = append(out.Disciplines, &rpc.CourseDiscipline{
			Id: d.ID, DepartmentId: d.DepartmentID, InstructorId: d.InstructorID, SubjectId: d.SubjectID, Type: d.Type,
			Subgroup: d.Subgroup, PlannedHours: d.PlannedHours, HoursPerClass: d.HoursPerClass,
		})
	}
	for _, period := range p.Calendar {
		out.Calendar = append(out.Calendar, &rpc.CoursePeriod{
			Type: period.Type, DateFrom: period.DateFrom.Format(time.DateOnly), DateTo: period.DateTo.Format(time.DateOnly),
		})
	}
	return out
}

func validateCoursePlanFilter(in *rpc.CoursePlanFetchRequest) error {
	if in.GetTermId() == "" {
		return invalid("выберите семестр")
	}
	if in.Course < 0 || in.Course > 6 {
		return invalid("укажите курс от 1 до 6")
	}
	return nil
}

func (s *Service) CoursePlans(ctx context.Context, in *rpc.CoursePlanFetchRequest) (*rpc.CoursePlanFetchResponse, error) {
	if err := validateCoursePlanFilter(in); err != nil {
		return nil, err
	}
	plans, err := s.store.CoursePlans(ctx, in.TermId, in.FacultyId, in.Course)
	if err != nil {
		return nil, err
	}
	faculties, err := s.store.Faculties(ctx, in.TermId)
	if err != nil {
		return nil, err
	}
	out := &rpc.CoursePlanFetchResponse{}
	for _, f := range faculties {
		out.Faculties = append(out.Faculties, facultyProto(f))
	}
	for _, p := range plans {
		out.Plans = append(out.Plans, coursePlanProto(p))
	}
	return out, nil
}

func planConflict(message string) error {
	return connect.NewError(connect.CodeFailedPrecondition, errors.New(message))
}

func (s *Service) SaveFaculty(ctx context.Context, in *rpc.Faculty) (*rpc.Faculty, error) {
	return s.SaveFacultyForTerm(ctx, "", in)
}

func (s *Service) SaveFacultyForTerm(ctx context.Context, termID string, in *rpc.Faculty) (*rpc.Faculty, error) {
	if !named(in.GetId(), in.GetName()) || len(in.Name) > 128 || in.Revision < 0 {
		return nil, invalid("укажите факультет")
	}
	f := curriculum.Faculty{ID: in.Id, Name: strings.TrimSpace(in.Name), Revision: in.Revision + 1, CycleFromCourse: curriculum.DefaultCycleFromCourse}
	if termID != "" {
		if in.CycleFromCourse < 1 || in.CycleFromCourse > 6 {
			return nil, invalid("укажите первый старший курс от 1 до 6")
		}
		f.CycleFromCourse = in.CycleFromCourse
	}
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		if termID != "" {
			term, err := tx.Term(ctx, termID)
			if errors.Is(err, gorm.ErrRecordNotFound) || err == nil && term.AcademicYear == 0 {
				return invalid("выберите учебный год для настройки циклов")
			}
			if err != nil {
				return err
			}
		}
		rows, err := tx.Faculties(ctx, termID)
		if err != nil {
			return err
		}
		var revision int32
		for _, row := range rows {
			if row.ID == f.ID {
				if row == f {
					return nil
				}
				revision = row.Revision
			} else if strings.EqualFold(row.Name, f.Name) {
				return invalid("факультет с таким названием уже есть")
			}
		}
		if revision != in.Revision {
			return planConflict("факультет изменился, откройте его заново")
		}
		if err := tx.SaveFaculty(ctx, &f); err != nil || termID == "" {
			return err
		}
		return tx.SaveFacultyCycleCourse(ctx, termID, f)
	})
	if err != nil {
		return nil, err
	}
	return facultyProto(f), nil
}

func readCoursePlan(in *rpc.CoursePlan) (curriculum.CoursePlan, error) {
	var p curriculum.CoursePlan
	if !named(in.GetId(), in.GetFacultyId()) || in.Revision < 0 {
		return p, invalid("выберите факультет и план")
	}
	from, to, err := dateRange(in.DateFrom, in.DateTo, 370)
	if err != nil {
		return p, err
	}
	p = curriculum.CoursePlan{
		ID: in.Id, Revision: in.Revision + 1, TermID: in.TermId, FacultyID: in.FacultyId,
		Course: in.Course, Semester: in.Semester, DateFrom: from, DateTo: to, Groups: append([]string{}, in.Groups...),
	}
	for _, d := range in.Disciplines {
		if (d.GetDepartmentId() != 0 || d.GetInstructorId() == "") && !IsDepartment(d.GetDepartmentId()) {
			return p, invalid("выберите кафедру")
		}
		p.Disciplines = append(p.Disciplines, curriculum.Discipline{
			ID: d.GetId(), DepartmentID: d.GetDepartmentId(), InstructorID: d.GetInstructorId(), SubjectID: d.GetSubjectId(), Type: d.GetType(),
			Subgroup: strings.TrimSpace(d.GetSubgroup()), PlannedHours: d.GetPlannedHours(), HoursPerClass: d.GetHoursPerClass(),
		})
	}
	for _, span := range in.Calendar {
		from, to, err := dateRange(span.GetDateFrom(), span.GetDateTo(), 370)
		if err != nil {
			return p, err
		}
		p.Calendar = append(p.Calendar, curriculum.Period{Type: span.Type, DateFrom: from, DateTo: to})
	}
	return p, nil
}

func (s *Service) SaveCoursePlan(ctx context.Context, in *rpc.CoursePlan) (*rpc.CoursePlan, error) {
	out, err := s.SaveCoursePlans(ctx, &rpc.CoursePlanSaveRequest{Plan: in}, false)
	return out.GetPlan(), err
}

func (s *Service) PreviewCoursePlan(ctx context.Context, in *rpc.CoursePlan) (*rpc.CoursePlan, error) {
	out, err := s.SaveCoursePlans(ctx, &rpc.CoursePlanSaveRequest{Plan: in}, true)
	return out.GetPlan(), err
}

func (s *Service) SaveCoursePlans(ctx context.Context, in *rpc.CoursePlanSaveRequest, preview bool) (*rpc.CoursePlanSaveResponse, error) {
	first, err := readCoursePlan(in.GetPlan())
	if err != nil {
		return nil, err
	}
	plans := []*curriculum.CoursePlan{&first}
	var second curriculum.CoursePlan
	if in.SecondPlan != nil {
		second, err = readCoursePlan(in.SecondPlan)
		if err != nil {
			return nil, err
		}
		if first.Semester != 1 || second.Semester != 2 || first.ID == second.ID || first.TermID != second.TermID ||
			first.FacultyID != second.FacultyID || first.Course != second.Course || !first.DateTo.Before(second.DateFrom) {
			return nil, invalid("укажите два последовательных семестра одного курса, факультета и учебного года")
		}
		plans = append(plans, &second)
	}
	rollbackPreview := errors.New("проверка учебного плана завершена")
	err = s.store.Write(ctx, func(tx *storage.Storage) error {
		if len(plans) == 2 {
			current, err := tx.CoursePlans(ctx, first.TermID, first.FacultyID, first.Course)
			if err != nil {
				return err
			}
			for _, old := range current {
				if old.ID == second.ID && !first.DateTo.Before(old.DateFrom) {
					slices.Reverse(plans)
				}
			}
		}
		for _, p := range plans {
			if err := saveCoursePlan(ctx, tx, p); err != nil {
				return err
			}
		}
		if preview {
			return rollbackPreview
		}
		return nil
	})
	if err != nil && !errors.Is(err, rollbackPreview) {
		return nil, err
	}
	out := &rpc.CoursePlanSaveResponse{Plan: coursePlanProto(first)}
	if in.SecondPlan != nil {
		out.SecondPlan = coursePlanProto(second)
	}
	return out, nil
}

func saveCoursePlan(ctx context.Context, tx *storage.Storage, p *curriculum.CoursePlan) error {
	subjects := make([]string, 0, len(p.Disciplines))
	for _, d := range p.Disciplines {
		subjects = append(subjects, d.SubjectID)
	}
	references, err := tx.EventReferences(ctx, []string{p.TermID}, subjects, nil)
	if err != nil {
		return err
	}
	c := catalogFromRows(references)
	term, ok := c.terms[p.TermID]
	if !ok {
		return invalid("выберите семестр")
	}
	if term.AcademicYear == 0 && p.Semester != 0 || term.AcademicYear != 0 && (p.Semester < 1 || p.Semester > 2) {
		return invalid("для учебного года выберите первый или второй семестр")
	}
	if err := p.Validate(term.DateFrom, term.DateTo, len(AcademicDurations())); err != nil {
		return invalid(err.Error())
	}
	for _, d := range p.Disciplines {
		if _, ok := c.subjects[d.SubjectID]; !ok {
			return invalid("выберите дисциплину из справочника")
		}
		if err := bindLoadSubject(ctx, tx, c, d.SubjectID, d.DepartmentID); err != nil {
			return err
		}
	}
	for i := range p.Disciplines {
		d := &p.Disciplines[i]
		d.DepartmentID = c.subjects[d.SubjectID].DepartmentID
	}
	faculties, err := tx.Faculties(ctx, p.TermID)
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(faculties, func(f curriculum.Faculty) bool { return f.ID == p.FacultyID }) {
		return invalid("выберите факультет из справочника")
	}
	plans, err := tx.CoursePlans(ctx, p.TermID, "", 0)
	if err != nil {
		return err
	}
	var revision int32
	for _, other := range plans {
		if other.ID == p.ID {
			if other.Course != p.Course || other.FacultyID != p.FacultyID || other.Semester != p.Semester {
				return invalid("курс, факультет и семестр сохранённого плана заданы при создании")
			}
			instructors := make(map[[2]string]string, len(other.Disciplines))
			for _, d := range other.Disciplines {
				instructors[[2]string{d.ID, d.SubjectID}] = d.InstructorID
			}
			for i := range p.Disciplines {
				d := &p.Disciplines[i]
				if d.InstructorID == "" {
					d.InstructorID = instructors[[2]string{d.ID, d.SubjectID}]
				}
			}
			if proto.Equal(coursePlanProto(*p), coursePlanProto(other)) {
				return nil
			}
			revision = other.Revision
			continue
		}
		sameCourse := other.FacultyID == p.FacultyID && other.Course == p.Course
		if other.Semester != p.Semester {
			if sameCourse && (p.Semester == 1 && !p.DateTo.Before(other.DateFrom) || p.Semester == 2 && !other.DateTo.Before(p.DateFrom)) {
				return invalid("первый семестр должен завершиться до начала второго")
			}
			continue
		}
		if sameCourse {
			return invalid("для этого курса уже есть план в семестре")
		}
		for _, group := range other.Groups {
			if slices.Contains(p.Groups, group) {
				return invalid("группа " + group + " уже привязана к другому плану семестра")
			}
		}
	}
	if revision != p.Revision-1 {
		return planConflict("учебный план изменился, откройте его заново")
	}
	if err := tx.SaveCoursePlan(ctx, p); err != nil {
		return err
	}
	if err := syncPlanWorkload(ctx, tx, *p); err != nil {
		return err
	}
	periods, err := tx.Periods(ctx, term.DateFrom, term.DateTo)
	if err != nil {
		return err
	}
	return syncPlanCalendar(ctx, tx, catalogFromRows(storage.Catalog{Periods: periods}), term, *p)
}

func syncPlanWorkload(ctx context.Context, tx *storage.Storage, p curriculum.CoursePlan) error {
	rows, err := tx.PlanWorkloads(ctx, p.ID)
	if err != nil {
		return err
	}
	existing := make(map[[2]string]models.WorkloadItem, len(rows))
	for _, row := range rows {
		existing[[2]string{*row.DisciplineID, row.Audiences[0].Group}] = row
	}
	for _, d := range p.Disciplines {
		for _, group := range p.Groups {
			key := [2]string{d.ID, group}
			old, found := existing[key]
			row := models.WorkloadItem{ID: old.ID, Revision: old.Revision + 1, TermID: p.TermID, SubjectID: d.SubjectID, Type: d.Type, DepartmentID: d.DepartmentID, InstructorID: d.InstructorID,
				DateFrom: p.DateFrom, DateTo: p.DateTo, PlannedHours: d.PlannedHours, HoursPerClass: d.HoursPerClass, DurationMinutes: workloadDuration(d.Type, d.HoursPerClass),
				Audiences: []models.Audience{{Group: group, Subgroup: d.Subgroup, Course: p.Course}}, CoursePlanID: &p.ID, DisciplineID: &d.ID}
			if found {
				delete(existing, key)
				used := old.PublishedHours + old.DraftHours
				sameDiscipline := old.SubjectID == row.SubjectID && old.Type == row.Type && old.Audiences[0].Subgroup == d.Subgroup
				sameDepartment := old.DepartmentID == row.DepartmentID
				if used > row.PlannedHours || used > 0 && (!sameDiscipline || old.InstructorID != row.InstructorID || !sameDepartment && old.DepartmentID != 0) {
					return planConflict("у группы " + group + " уже размещены часы по этой позиции")
				}
				if err := guardCycleWorkload(ctx, tx, old, row); err != nil {
					return err
				}
				if sameDiscipline && sameDepartment && old.InstructorID == row.InstructorID && old.PlannedHours == row.PlannedHours && old.HoursPerClass == row.HoursPerClass &&
					old.DateFrom.Equal(row.DateFrom) && old.DateTo.Equal(row.DateTo) {
					continue
				}
			} else {
				row.ID = newID()
			}
			saved, err := tx.SaveWorkload(ctx, &row)
			if err != nil {
				return err
			}
			if !saved {
				return planConflict("позиция нагрузки изменилась")
			}
		}
	}
	for _, old := range existing {
		ok, err := tx.RemovePlanWorkload(ctx, old)
		if err != nil {
			return err
		}
		if !ok {
			return planConflict("у удаляемой позиции есть история размещений группы " + old.Audiences[0].Group)
		}
	}
	return nil
}

func syncPlanCalendar(ctx context.Context, tx *storage.Storage, c catalog, term models.Term, p curriculum.CoursePlan) error {
	periods := slices.DeleteFunc(slices.Clone(c.Periods), func(span models.AcademicPeriod) bool { return span.CoursePlanID != nil && *span.CoursePlanID == p.ID })
	existing := catalogFromRows(storage.Catalog{Periods: periods})
	var inherited []models.AcademicPeriod
	var adopted []string
	type periodStart struct {
		group string
		date  time.Time
	}
	previousIDs := make(map[periodStart]string)
	for _, span := range c.Periods {
		if span.CoursePlanID != nil && *span.CoursePlanID == p.ID {
			previousIDs[periodStart{span.Group, span.DateFrom}] = span.ID
		}
	}
	for _, group := range p.Groups {
		for _, span := range p.Calendar {
			id := fmt.Sprintf("kug-%x", sha256.Sum256([]byte(p.ID+"\x00"+group+"\x00"+span.DateFrom.Format(time.DateOnly))))
			if previous := previousIDs[periodStart{group, span.DateFrom}]; previous != "" {
				id = previous
			}
			row := models.AcademicPeriod{ID: id, TermID: p.TermID, Group: group, Course: p.Course, DateFrom: span.DateFrom, DateTo: span.DateTo, Type: span.Type, CoursePlanID: &p.ID}
			for _, other := range existing.periods[[3]string{p.TermID, group, ""}] {
				if other.CoursePlanID == nil && other.Course == row.Course && other.Type == row.Type &&
					other.DateFrom.Equal(row.DateFrom) && other.DateTo.Equal(row.DateTo) {
					row.ID = other.ID
					adopted = append(adopted, other.ID)
					continue
				}
				if !row.DateFrom.After(other.DateTo) && !other.DateFrom.After(row.DateTo) {
					return invalid("КУГ пересекается с учебным периодом группы " + group)
				}
			}
			inherited = append(inherited, row)
		}
	}
	periods = slices.DeleteFunc(periods, func(span models.AcademicPeriod) bool { return slices.Contains(adopted, span.ID) })
	after := catalogFromRows(storage.Catalog{Periods: append(periods, inherited...)})
	events, err := tx.TermEvents(ctx, term)
	if err != nil {
		return err
	}
	for _, e := range events {
		if e.Date == nil {
			continue
		}
		for _, a := range e.Audiences {
			if !slices.Contains(p.Groups, a.Group) {
				continue
			}
			if problem := after.periodProblem(e, a); problem != "" && problem != c.periodProblem(e, a) {
				return planConflict(fmt.Sprintf("занятие группы %s %s: %s", a.Group, e.Date.Format(time.DateOnly), problem))
			}
		}
	}
	outside, err := tx.PlanPlacementOutside(ctx, p)
	if err != nil {
		return err
	}
	if outside {
		return planConflict("размещённое занятие выходит за новый период обучения")
	}
	return tx.ReplacePlanPeriods(ctx, p.ID, adopted, inherited)
}
