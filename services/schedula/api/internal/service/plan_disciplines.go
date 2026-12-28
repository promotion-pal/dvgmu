package service

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"

	rpc "fesmu/contract/schedula/service"
)

func (s *Service) CoursePlanOptions(ctx context.Context, term string) (*rpc.CoursePlanOptionsFetchResponse, error) {
	rows, err := s.store.CoursePlanOptions(ctx, term)
	if err != nil {
		return nil, err
	}
	out := &rpc.CoursePlanOptionsFetchResponse{}
	for _, row := range rows {
		out.Options = append(out.Options, &rpc.CoursePlanOption{
			TermId: row.TermID, TermName: row.TermName, FacultyId: row.FacultyID, FacultyName: row.FacultyName,
			Course: row.Course, Semester: row.Semester,
		})
	}
	return out, nil
}

func (s *Service) CoursePlanDisciplines(ctx context.Context, in *rpc.CoursePlanDisciplinesFetchRequest) (*rpc.CoursePlanDisciplinesFetchResponse, error) {
	if strings.TrimSpace(in.TermId) == "" || strings.TrimSpace(in.FacultyId) == "" || in.Course < 1 || in.Course > 6 {
		return nil, invalid("выберите учебный период, факультет и курс от 1 до 6")
	}
	if in.Semester < 0 || in.Semester > 2 {
		return nil, invalid("выберите первый или второй семестр")
	}
	if in.DepartmentId != 0 && !IsDepartment(in.DepartmentId) {
		return nil, invalid("выберите кафедру")
	}
	plans, err := s.store.CoursePlanDisciplines(ctx, in.TermId, in.FacultyId, in.Course, in.Semester, in.DepartmentId)
	if err != nil {
		return nil, err
	}
	if len(plans) == 0 {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("учебный план не найден"))
	}
	if len(plans) > 1 {
		return nil, invalid("для этого курса есть два плана, укажите семестр 1 или 2")
	}
	p := plans[0]
	out := &rpc.CoursePlanDisciplinesFetchResponse{
		TermId: in.TermId, FacultyId: in.FacultyId, FacultyName: p.FacultyName, Course: in.Course,
		PlanId: p.ID, Semester: p.Semester, Groups: p.Groups,
	}
	for _, d := range p.Disciplines {
		out.Disciplines = append(out.Disciplines, &rpc.CoursePlanDiscipline{
			Id: d.ID, SubjectId: d.SubjectID, SubjectName: d.SubjectName, DepartmentId: d.DepartmentID,
			Type: d.Type, PlannedHours: d.PlannedHours, HoursPerClass: d.HoursPerClass, Subgroup: d.Subgroup,
		})
	}
	return out, nil
}
