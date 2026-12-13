package manualimport

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	relationshipNS   = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
	MaxWorkbookBytes = 700 << 10
	maxZipPart       = 12 << 20
	maxZipExpanded   = 32 << 20
	maxCellText      = 4096
	maxSheetRows     = 10000
	maxSheetCols     = 2048
)

var invalidWorkbook = errors.New("ожидается книга Excel .xlsx")

type workbook struct {
	reader  map[string]*zip.File
	sheets  []worksheetLink
	strings []string
}

type relationship struct {
	ID     string `xml:"Id,attr"`
	Kind   string `xml:"Type,attr"`
	Target string `xml:"Target,attr"`
	Mode   string `xml:"TargetMode,attr"`
}

type worksheetLink struct {
	Name  string `xml:"name,attr"`
	ID    string `xml:"http://schemas.openxmlformats.org/officeDocument/2006/relationships id,attr"`
	State string `xml:"state,attr"`
	file  string
}

func openWorkbook(data []byte) (*workbook, error) {
	if len(data) < 4 || len(data) > MaxWorkbookBytes || string(data[:4]) != "PK\x03\x04" {
		return nil, invalidWorkbook
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(z.File) > 160 {
		return nil, invalidWorkbook
	}
	w := &workbook{reader: make(map[string]*zip.File, len(z.File))}
	var total uint64
	for _, file := range z.File {
		if !safeZipPath(file.Name) || w.reader[file.Name] != nil || file.UncompressedSize64 > maxZipPart {
			return nil, invalidWorkbook
		}
		total += file.UncompressedSize64
		if total > maxZipExpanded {
			return nil, invalidWorkbook
		}
		w.reader[file.Name] = file
	}
	var types struct {
		XMLName   xml.Name `xml:"http://schemas.openxmlformats.org/package/2006/content-types Types"`
		Overrides []struct {
			Part string `xml:"PartName,attr"`
			Type string `xml:"ContentType,attr"`
		} `xml:"Override"`
	}
	if err := w.readXML("[Content_Types].xml", &types); err != nil {
		return nil, err
	}
	validType := false
	for _, override := range types.Overrides {
		if override.Part == "/xl/workbook.xml" {
			validType = override.Type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
		}
	}
	if !validType {
		return nil, invalidWorkbook
	}
	var manifest struct {
		XMLName xml.Name        `xml:"http://schemas.openxmlformats.org/spreadsheetml/2006/main workbook"`
		Sheets  []worksheetLink `xml:"sheets>sheet"`
	}
	var links struct {
		XMLName xml.Name       `xml:"http://schemas.openxmlformats.org/package/2006/relationships Relationships"`
		Items   []relationship `xml:"Relationship"`
	}
	if err := w.readXML("xl/workbook.xml", &manifest); err != nil {
		return nil, err
	}
	if err := w.readXML("xl/_rels/workbook.xml.rels", &links); err != nil {
		return nil, err
	}
	byID := make(map[string]relationship)
	for _, link := range links.Items {
		if link.ID == "" || byID[link.ID].ID != "" {
			return nil, invalidWorkbook
		}
		byID[link.ID] = link
		if link.Kind == relationshipNS+"sharedStrings" {
			if w.strings != nil || link.Mode == "External" {
				return nil, invalidWorkbook
			}
			file, err := targetPath(link.Target)
			if err != nil {
				return nil, err
			}
			var data struct {
				XMLName xml.Name   `xml:"http://schemas.openxmlformats.org/spreadsheetml/2006/main sst"`
				Items   []richText `xml:"si"`
			}
			if err := w.readXML(file, &data); err != nil {
				return nil, err
			}
			w.strings = make([]string, len(data.Items))
			for i, item := range data.Items {
				w.strings[i] = item.text()
			}
		}
	}
	targets := make(map[string]bool)
	names := make(map[string]bool)
	for _, sheet := range manifest.Sheets {
		link := byID[sheet.ID]
		if link.Kind != relationshipNS+"worksheet" || link.Mode == "External" {
			return nil, invalidWorkbook
		}
		file, err := targetPath(link.Target)
		if err != nil {
			return nil, err
		}
		name := strings.ToLower(strings.TrimSpace(sheet.Name))
		if name == "" || names[name] || targets[file] || w.reader[file] == nil {
			return nil, invalidWorkbook
		}
		names[name], targets[file] = true, true
		sheet.file = file
		if sheet.State == "" || sheet.State == "visible" {
			w.sheets = append(w.sheets, sheet)
		} else if sheet.State != "hidden" && sheet.State != "veryHidden" {
			return nil, invalidWorkbook
		}
	}
	if len(w.sheets) == 0 || len(w.sheets) > 24 {
		return nil, invalidWorkbook
	}
	return w, nil
}

func safeZipPath(name string) bool {
	name = strings.TrimSuffix(name, "/")
	return name != "" && name != "." && name != ".." && !strings.ContainsAny(name, "\\:\x00") &&
		!strings.HasPrefix(name, "/") && !strings.HasPrefix(name, "../") &&
		path.Clean(name) == name
}

func targetPath(target string) (string, error) {
	name := "xl/" + target
	if strings.HasPrefix(target, "/") {
		name = target[1:]
	}
	if !safeZipPath(name) || !strings.HasPrefix(name, "xl/") {
		return "", invalidWorkbook
	}
	return name, nil
}

func (w *workbook) readXML(name string, data any) error {
	file := w.reader[name]
	if file == nil {
		return invalidWorkbook
	}
	r, err := file.Open()
	if err != nil {
		return invalidWorkbook
	}
	defer r.Close()
	var buf bytes.Buffer
	buf.Grow(int(file.UncompressedSize64) + bytes.MinRead)
	_, err = buf.ReadFrom(io.LimitReader(r, int64(file.UncompressedSize64)+1))
	raw := buf.Bytes()
	if err != nil || len(raw) != int(file.UncompressedSize64) || bytes.Contains(raw, []byte("<!DOCTYPE")) || !utf8.Valid(raw) {
		return invalidWorkbook
	}
	d := xml.NewDecoder(bytes.NewReader(raw))
	if err := d.Decode(data); err != nil {
		return invalidWorkbook
	}
	for {
		token, err := d.Token()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return invalidWorkbook
		}
		switch t := token.(type) {
		case xml.CharData:
			if len(bytes.TrimSpace(t)) != 0 {
				return invalidWorkbook
			}
		case xml.Comment:
		default:
			return invalidWorkbook
		}
	}
}

type richText struct {
	Value string   `xml:"t"`
	Runs  []string `xml:"r>t"`
}

func (r richText) text() string { return r.Value + strings.Join(r.Runs, "") }

type rawCell struct {
	Ref     string   `xml:"r,attr"`
	Type    string   `xml:"t,attr"`
	Value   string   `xml:"v"`
	Formula *string  `xml:"f"`
	Inline  richText `xml:"is"`
}

type cellPos struct {
	row int
	col int
}

type sheetData struct {
	name    string
	cells   map[cellPos]rawCell
	anchors map[cellPos]cellPos
	last    int
}

type sheetRows struct {
	sheet          *sheetData
	maxRow, maxCol int
	count          int
	row            struct {
		Number int       `xml:"r,attr"`
		Cells  []rawCell `xml:"c"`
	}
}

func (rows *sheetRows) UnmarshalXML(d *xml.Decoder, start xml.StartElement) error {
	rows.count++
	if rows.count > maxSheetRows {
		return invalidWorkbook
	}
	row := &rows.row
	row.Number = 0
	clear(row.Cells)
	row.Cells = row.Cells[:0]
	if err := d.DecodeElement(row, &start); err != nil {
		return err
	}
	if row.Number < 1 || row.Number > maxSheetRows || len(row.Cells) > maxSheetCols {
		return invalidWorkbook
	}
	if row.Number > rows.maxRow {
		return nil
	}
	s := rows.sheet
	for _, c := range row.Cells {
		pos, ok := parseCellPos(c.Ref)
		if !ok || pos.row != row.Number {
			return invalidWorkbook
		}
		if pos.col > rows.maxCol {
			continue
		}
		if _, duplicate := s.cells[pos]; duplicate {
			return invalidWorkbook
		}
		s.last = max(s.last, row.Number)
		s.cells[pos] = c
	}
	return nil
}

func (w *workbook) loadSheet(link worksheetLink, maxRow, maxCol, headerRows int) (*sheetData, error) {
	var raw struct {
		XMLName xml.Name  `xml:"http://schemas.openxmlformats.org/spreadsheetml/2006/main worksheet"`
		Rows    sheetRows `xml:"sheetData>row"`
		Merges  []struct {
			Ref string `xml:"ref,attr"`
		} `xml:"mergeCells>mergeCell"`
	}
	s := &sheetData{name: link.Name, cells: make(map[cellPos]rawCell), anchors: make(map[cellPos]cellPos)}
	raw.Rows = sheetRows{sheet: s, maxRow: maxRow, maxCol: maxCol}
	if err := w.readXML(link.file, &raw); err != nil {
		return nil, err
	}
	if len(raw.Merges) > 10000 {
		return nil, invalidWorkbook
	}
	for _, entry := range raw.Merges {
		first, last, ok := strings.Cut(entry.Ref, ":")
		start, validStart := parseCellPos(first)
		end, validEnd := parseCellPos(last)
		if !ok || !validStart || !validEnd || end.row < start.row || end.col < start.col {
			return nil, invalidWorkbook
		}
		for row := start.row; row <= min(end.row, headerRows); row++ {
			for col := start.col; col <= min(end.col, maxCol); col++ {
				pos := cellPos{row, col}
				if _, exists := s.anchors[pos]; exists {
					return nil, fmt.Errorf("%s: пересекаются объединённые ячейки заголовка", s.source(row, col))
				}
				s.anchors[pos] = start
			}
		}
	}
	return s, nil
}

func parseCellPos(s string) (cellPos, bool) {
	var col, i int
	for i < len(s) && s[i] >= 'A' && s[i] <= 'Z' {
		col = 26*col + int(s[i]-'A'+1)
		if col > 16384 {
			return cellPos{}, false
		}
		i++
	}
	if i == 0 || i == len(s) || s[i] < '1' || s[i] > '9' {
		return cellPos{}, false
	}
	row, err := strconv.Atoi(s[i:])
	return cellPos{row, col}, err == nil && row <= 1048576
}

func columnName(col int) string {
	var name string
	for col > 0 {
		col--
		name = string(rune('A'+col%26)) + name
		col /= 26
	}
	return name
}

func (s *sheetData) source(row, col int) string {
	return fmt.Sprintf("%s!%s%d", s.name, columnName(col), row)
}

func (s *sheetData) anchor(row, col int) cellPos {
	pos := cellPos{row, col}
	if start, merged := s.anchors[pos]; merged {
		return start
	}
	return pos
}

func (w *workbook) value(s *sheetData, row, col int, numeric bool) (string, error) {
	c := s.cells[cellPos{row, col}]
	if c.Ref == "" {
		return "", nil
	}
	bad := func() (string, error) {
		return "", fmt.Errorf("%s: ожидалось значение ячейки", s.source(row, col))
	}
	if c.Formula != nil {
		return "", fmt.Errorf("%s: формула вместо значения", s.source(row, col))
	}
	var raw string
	switch c.Type {
	case "s":
		i, err := strconv.Atoi(c.Value)
		if err != nil || i < 0 || i >= len(w.strings) {
			return bad()
		}
		raw = w.strings[i]
	case "inlineStr":
		raw = c.Inline.text()
	case "str":
		raw = c.Value
	case "", "n":
		if c.Value != "" && !numeric {
			return bad()
		}
		raw = c.Value
	default:
		return bad()
	}
	raw = strings.TrimSpace(strings.ReplaceAll(raw, "\u00a0", " "))
	if len(raw) > maxCellText || strings.ContainsRune(raw, 0) {
		return bad()
	}
	return raw, nil
}
