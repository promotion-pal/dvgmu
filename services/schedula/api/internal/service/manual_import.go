package service

import (
	"context"
	"strings"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	rpc "fesmu/contract/schedula/service"
	"google.golang.org/protobuf/proto"
)

func (s *Service) CreateSubjects(ctx context.Context, in *pb.Catalog) (*rpc.CatalogSaveResponse, error) {
	subjects := in.GetSubjects()
	if len(subjects) == 0 || !proto.Equal(in, &pb.Catalog{Subjects: subjects}) {
		return nil, invalid("передайте только новые дисциплины")
	}
	rows := make([]models.Subject, 0, len(subjects))
	ids := make(map[string]bool, len(subjects))
	for _, subject := range subjects {
		id := subject.GetId()
		if id == "" {
			id = newID()
		}
		if !named(id, subject.GetName()) || !IsDepartment(subject.GetDepartmentId()) ||
			subject.ExpectedDepartmentId != nil || subject.ExpectedName != "" {
			return nil, invalid("укажите название и кафедру для каждой новой дисциплины")
		}
		if ids[id] {
			return nil, invalid("идентификатор дисциплины повторяется в запросе")
		}
		ids[id] = true
		rows = append(rows, models.Subject{
			ID: id, Name: strings.Join(strings.Fields(subject.Name), " "), DepartmentID: subject.DepartmentId,
		})
	}
	out := &rpc.CatalogSaveResponse{}
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		existing, err := tx.Subjects(ctx, storage.SubjectFilter{})
		if err != nil {
			return err
		}
		byName := make(map[string][]int32, len(existing))
		byID := make(map[string]string, len(existing))
		for _, subject := range existing {
			name := strings.ToLower(subject.Name)
			byID[subject.ID] = name
			byName[name] = append(byName[name], subject.DepartmentID)
		}
		var insert []models.Subject
		for _, subject := range rows {
			name := strings.ToLower(subject.Name)
			departments := byName[name]
			other, occupied := byID[subject.ID]
			if occupied && other != name || len(departments) > 1 || len(departments) == 1 && departments[0] != subject.DepartmentID {
				return planConflict("проверьте название и кафедру дисциплины «" + subject.Name + "»: в справочнике уже есть другая запись")
			}
			if len(departments) == 1 {
				out.SubjectsUnchanged++
				continue
			}
			byName[name] = []int32{subject.DepartmentID}
			insert = append(insert, subject)
			out.SubjectsCreated++
		}
		return tx.InsertCatalogSubjects(ctx, insert)
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
