package service

import (
	"context"
	"strings"
	"unicode/utf8"

	"dvgmu/schedula/internal/storage"
	rpc "fesmu/contract/schedula/service"
)

func plxDepartmentProto(row storage.PLXDepartment) *rpc.PlxDepartmentMapping {
	return &rpc.PlxDepartmentMapping{
		Number: row.Number, Abbreviation: row.Abbreviation, Name: row.Name,
		DepartmentId: row.DepartmentID, Revision: row.Revision,
	}
}

func (s *Service) PLXDepartments(ctx context.Context) ([]*rpc.PlxDepartmentMapping, error) {
	rows, err := s.store.PLXDepartments(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]*rpc.PlxDepartmentMapping, 0, len(rows))
	for _, row := range rows {
		out = append(out, plxDepartmentProto(row))
	}
	return out, nil
}

func (s *Service) SavePLXDepartment(ctx context.Context, in *rpc.PlxDepartmentSaveRequest) (*rpc.PlxDepartmentMapping, error) {
	m := in.GetMapping()
	if m == nil || !IsDepartment(m.DepartmentId) || m.Revision < 0 || in.Remove && m.Revision == 0 {
		return nil, invalid("проверьте кафедру MDM и версию соответствия")
	}
	clean := func(value string) string { return strings.Join(strings.Fields(value), " ") }
	row := storage.PLXDepartment{
		Number: clean(m.Number), Abbreviation: clean(m.Abbreviation), Name: clean(m.Name),
		DepartmentID: m.DepartmentId, Revision: m.Revision,
	}
	key := strings.Join([]string{row.Number, row.Abbreviation, row.Name}, "\n")
	if row.Name == "" || strings.ContainsRune(key, 0) || utf8.RuneCountInString(row.Number) > 64 ||
		utf8.RuneCountInString(row.Abbreviation) > 128 || utf8.RuneCountInString(row.Name) > 512 {
		return nil, invalid("проверьте номер, сокращение и название кафедры PLX")
	}
	key = strings.ReplaceAll(strings.ToLower(key), "ё", "е")
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		var ok bool
		var err error
		if in.Remove {
			ok, err = tx.DeletePLXDepartment(ctx, key, row.Revision)
		} else {
			ok, err = tx.SavePLXDepartment(ctx, key, &row)
		}
		if err != nil {
			return err
		}
		if !ok {
			return planConflict("соответствие кафедры изменилось, обновите список")
		}
		return nil
	})
	if err != nil || in.Remove {
		return nil, err
	}
	return plxDepartmentProto(row), nil
}
