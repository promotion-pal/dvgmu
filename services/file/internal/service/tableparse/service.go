package tableparse

import "dvgmu/file/internal/utils/tableparser"

// Service owns the Files table-parsing use case and delegates format-specific
// cell reading to the reusable tableparser utility.
type Service struct{}

func New() *Service { return &Service{} }

func (s *Service) Parse(fileName string, content []byte, sheetName string, firstRow int, fields []tableparser.FieldMapping) (*tableparser.Result, error) {
	return tableparser.Parse(fileName, content, tableparser.Options{
		SheetName: sheetName,
		FirstRow:  firstRow,
		Fields:    fields,
	})
}
