// Package tableparser reads bounded spreadsheet and delimited-text files and
// extracts only the columns requested by the caller.
package tableparser

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/xuri/excelize/v2"
)

const (
	maxFileBytes       = 20 << 20
	maxUnpackedBytes   = 64 << 20
	maxUnpackedXML     = 8 << 20
	maxRows            = 50_000
	maxColumns         = 256
	maxFields          = 128
	maxCellRunes       = 16_384
	defaultFirstRow    = 1
	maxSpreadsheetCols = 16_384
)

var (
	ErrUnsupportedFormat = errors.New("unsupported table file format; use XLSX, CSV, or TSV")
	ErrFileTooLarge      = errors.New("table file exceeds the maximum size")
	ErrInvalidMapping    = errors.New("invalid table column mapping")
	ErrInvalidTable      = errors.New("invalid table file")
)

// FieldMapping maps a stable destination field name to an Excel column
// reference (for example, "A" or "AC"). Column references are independent
// of the spreadsheet's header text, so each Files submodule can supply its
// own schema without embedding domain-specific parsing rules here.
type FieldMapping struct {
	Field  string
	Column string
}

// Options controls extraction. FirstRow is one-based and defaults to 1.
// SheetName is used only for XLSX; when empty, the first worksheet is read.
type Options struct {
	SheetName string
	FirstRow  int
	Fields    []FieldMapping
}

type Row struct {
	Number int
	Values map[string]string
}

type Result struct {
	SheetName string
	Rows      []Row
}

// Parse reads an XLSX workbook or a UTF-8 CSV/TSV file. It enforces input,
// expansion, row, column, and cell limits before returning extracted values.
func Parse(fileName string, content []byte, opts Options) (*Result, error) {
	if len(content) == 0 {
		return nil, fmt.Errorf("%w: empty input", ErrInvalidTable)
	}
	if len(content) > maxFileBytes {
		return nil, ErrFileTooLarge
	}
	firstRow := opts.FirstRow
	if firstRow == 0 {
		firstRow = defaultFirstRow
	}
	if firstRow < 1 {
		return nil, fmt.Errorf("%w: first_row must be positive", ErrInvalidMapping)
	}
	if firstRow > maxRows+1 {
		return nil, fmt.Errorf("%w: first_row exceeds the row limit", ErrInvalidMapping)
	}
	columns, err := validateMappings(opts.Fields)
	if err != nil {
		return nil, err
	}

	switch strings.ToLower(filepath.Ext(filepath.Base(fileName))) {
	case ".xlsx":
		return parseXLSX(content, opts, firstRow, columns)
	case ".csv", ".tsv":
		delimiter := rune(',')
		if strings.EqualFold(filepath.Ext(fileName), ".tsv") {
			delimiter = '\t'
		}
		return parseDelimited(content, delimiter, firstRow, columns)
	default:
		return nil, ErrUnsupportedFormat
	}
}

func validateMappings(fields []FieldMapping) (map[string]int, error) {
	if len(fields) == 0 || len(fields) > maxFields {
		return nil, fmt.Errorf("%w: provide 1 to %d fields", ErrInvalidMapping, maxFields)
	}
	columns := make(map[string]int, len(fields))
	seenFields := make(map[string]struct{}, len(fields))
	used := make(map[int]struct{}, len(fields))
	for _, field := range fields {
		name := strings.TrimSpace(field.Field)
		if name == "" || len(name) > 80 {
			return nil, fmt.Errorf("%w: field name is empty or too long", ErrInvalidMapping)
		}
		key := strings.ToLower(name)
		if _, ok := seenFields[key]; ok {
			return nil, fmt.Errorf("%w: duplicate field %q", ErrInvalidMapping, name)
		}
		index, err := columnIndex(field.Column)
		if err != nil {
			return nil, err
		}
		if _, ok := used[index]; ok {
			return nil, fmt.Errorf("%w: column %q is mapped more than once", ErrInvalidMapping, field.Column)
		}
		columns[name] = index
		seenFields[key] = struct{}{}
		used[index] = struct{}{}
	}
	return columns, nil
}

func columnIndex(column string) (int, error) {
	column = strings.ToUpper(strings.TrimSpace(column))
	if column == "" {
		return 0, fmt.Errorf("%w: column is empty", ErrInvalidMapping)
	}
	value := 0
	for _, r := range column {
		if r < 'A' || r > 'Z' {
			return 0, fmt.Errorf("%w: invalid column %q", ErrInvalidMapping, column)
		}
		value = value*26 + int(r-'A'+1)
		if value > maxSpreadsheetCols {
			return 0, fmt.Errorf("%w: column %q is out of range", ErrInvalidMapping, column)
		}
	}
	return value - 1, nil
}

func parseDelimited(content []byte, delimiter rune, firstRow int, columns map[string]int) (*Result, error) {
	if !utf8.Valid(content) {
		return nil, fmt.Errorf("%w: CSV/TSV must be UTF-8", ErrInvalidTable)
	}
	reader := csv.NewReader(bytes.NewReader(content))
	reader.Comma = delimiter
	reader.FieldsPerRecord = -1
	reader.LazyQuotes = false
	reader.ReuseRecord = true
	return consumeRows(reader, "", firstRow, columns)
}

type recordReader interface {
	Read() ([]string, error)
}

func consumeRows(reader recordReader, sheet string, firstRow int, columns map[string]int) (*Result, error) {
	result := &Result{SheetName: sheet, Rows: make([]Row, 0)}
	rowNumber := 0
	for {
		cells, err := reader.Read()
		if errors.Is(err, io.EOF) {
			return result, nil
		}
		if err != nil {
			return nil, fmt.Errorf("%w at row %d: %v", ErrInvalidTable, rowNumber+1, err)
		}
		rowNumber++
		if rowNumber > maxRows+firstRow-1 {
			return nil, fmt.Errorf("%w: row limit (%d) exceeded", ErrInvalidTable, maxRows)
		}
		if rowNumber < firstRow {
			continue
		}
		if len(cells) > maxColumns {
			return nil, fmt.Errorf("%w at row %d: column limit (%d) exceeded", ErrInvalidTable, rowNumber, maxColumns)
		}
		values := make(map[string]string, len(columns))
		anyValue := false
		for field, index := range columns {
			if index >= len(cells) {
				values[field] = ""
				continue
			}
			value := cells[index]
			if utf8.RuneCountInString(value) > maxCellRunes {
				return nil, fmt.Errorf("%w at row %d: cell value is too long", ErrInvalidTable, rowNumber)
			}
			value = strings.TrimSpace(value)
			values[field] = value
			anyValue = anyValue || value != ""
		}
		if anyValue {
			result.Rows = append(result.Rows, Row{Number: rowNumber, Values: values})
		}
		if len(result.Rows) > maxRows {
			return nil, fmt.Errorf("%w: row limit (%d) exceeded", ErrInvalidTable, maxRows)
		}
	}
}

type xlsxRows interface {
	Next() bool
	Columns(...excelize.Options) ([]string, error)
	Error() error
	Close() error
}

func parseXLSX(content []byte, opts Options, firstRow int, columns map[string]int) (*Result, error) {
	if len(content) < 4 || !bytes.Equal(content[:2], []byte{'P', 'K'}) {
		return nil, fmt.Errorf("%w: XLSX is not a ZIP-based workbook", ErrInvalidTable)
	}
	workbook, err := excelize.OpenReader(bytes.NewReader(content), excelize.Options{
		UnzipSizeLimit:    maxUnpackedBytes,
		UnzipXMLSizeLimit: maxUnpackedXML,
	})
	if err != nil {
		return nil, fmt.Errorf("%w: cannot open XLSX workbook: %v", ErrInvalidTable, err)
	}
	defer workbook.Close()

	sheet := strings.TrimSpace(opts.SheetName)
	if sheet == "" {
		sheet = workbook.GetSheetName(0)
	}
	if sheet == "" {
		return nil, fmt.Errorf("%w: workbook contains no worksheets", ErrInvalidTable)
	}
	rows, err := workbook.Rows(sheet)
	if err != nil {
		return nil, fmt.Errorf("%w: cannot open worksheet", ErrInvalidTable)
	}
	return consumeXLSXRows(rows, sheet, firstRow, columns)
}

func consumeXLSXRows(rows xlsxRows, sheet string, firstRow int, columns map[string]int) (*Result, error) {
	defer rows.Close()
	result := &Result{SheetName: sheet, Rows: make([]Row, 0)}
	rowNumber := 0
	for rows.Next() {
		rowNumber++
		if rowNumber > maxRows+firstRow-1 {
			return nil, fmt.Errorf("%w: row limit (%d) exceeded", ErrInvalidTable, maxRows)
		}
		cells, err := rows.Columns(excelize.Options{RawCellValue: false})
		if err != nil {
			return nil, fmt.Errorf("%w at row %d: cannot read cells", ErrInvalidTable, rowNumber)
		}
		if rowNumber < firstRow {
			continue
		}
		if len(cells) > maxColumns {
			return nil, fmt.Errorf("%w at row %d: column limit (%d) exceeded", ErrInvalidTable, rowNumber, maxColumns)
		}
		values := make(map[string]string, len(columns))
		anyValue := false
		for field, index := range columns {
			if index >= len(cells) {
				values[field] = ""
				continue
			}
			value := cells[index]
			if utf8.RuneCountInString(value) > maxCellRunes {
				return nil, fmt.Errorf("%w at row %d: cell value is too long", ErrInvalidTable, rowNumber)
			}
			value = strings.TrimSpace(value)
			values[field] = value
			anyValue = anyValue || value != ""
		}
		if anyValue {
			result.Rows = append(result.Rows, Row{Number: rowNumber, Values: values})
		}
		if len(result.Rows) > maxRows {
			return nil, fmt.Errorf("%w: row limit (%d) exceeded", ErrInvalidTable, maxRows)
		}
	}
	if err := rows.Error(); err != nil {
		return nil, fmt.Errorf("%w: worksheet read failed: %v", ErrInvalidTable, err)
	}
	return result, nil
}
