package storage

import "context"

type PLXDepartment struct {
	Number       string
	Abbreviation string
	Name         string
	DepartmentID int32
	Revision     int32
}

func (s *Storage) PLXDepartments(ctx context.Context) ([]PLXDepartment, error) {
	var rows []PLXDepartment
	err := s.db.WithContext(ctx).Table("plx_departments").Order("name, number, abbreviation").Find(&rows).Error
	return rows, err
}

func (s *Storage) SavePLXDepartment(ctx context.Context, key string, row *PLXDepartment) (bool, error) {
	db := s.db.WithContext(ctx)
	if row.Revision == 0 {
		db = db.Raw(`INSERT INTO plx_departments (source_key, number, abbreviation, name, department_id)
			VALUES (?, ?, ?, ?, ?) ON CONFLICT (source_key) DO NOTHING
			RETURNING number, abbreviation, name, department_id, revision`,
			key, row.Number, row.Abbreviation, row.Name, row.DepartmentID)
	} else {
		db = db.Raw(`UPDATE plx_departments SET department_id = ?, revision = DEFAULT
			WHERE source_key = ? AND revision = ? RETURNING number, abbreviation, name, department_id, revision`,
			row.DepartmentID, key, row.Revision)
	}
	result := db.Scan(row)
	return result.RowsAffected == 1, result.Error
}

func (s *Storage) DeletePLXDepartment(ctx context.Context, key string, revision int32) (bool, error) {
	result := s.db.WithContext(ctx).Exec("DELETE FROM plx_departments WHERE source_key = ? AND revision = ?", key, revision)
	return result.RowsAffected == 1, result.Error
}
