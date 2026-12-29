package salaria

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"path"
	"strconv"
	"strings"
)

// Read only the exported values. Never follow external links, run formulas or
// unpack files to disk. Sparse rows preserve the coordinates of merged cells.
const maxWorkbook = 16 << 20

var badWorkbook = errors.New("invalid payslip workbook")

type cellText struct {
	Text string   `xml:"t"`
	Runs []string `xml:"r>t"`
}

func (v cellText) value() string {
	return strings.Join(strings.Fields(v.Text+strings.Join(v.Runs, "")), " ")
}

type sheetRow struct {
	number   uint32
	values   map[string]string
	paidUnit string
}

type workbook struct {
	files     map[string]*zip.File
	shared    []string
	paidUnits []string
	remaining int64
	textLeft  int
}

func (w *workbook) read(name string, handle func(*xml.Decoder) error) error {
	f := w.files[name]
	if f == nil || f.UncompressedSize64 > uint64(w.remaining) {
		return badWorkbook
	}
	source, err := f.Open()
	if err != nil {
		return err
	}
	defer source.Close()
	input := &io.LimitedReader{R: source, N: w.remaining + 1}
	if err = handle(xml.NewDecoder(input)); err != nil {
		return err
	}
	w.remaining = input.N - 1
	if w.remaining < 0 {
		return badWorkbook
	}
	return nil
}

func elements(dec *xml.Decoder, tag string, visit func(xml.StartElement) error) error {
	for {
		token, err := dec.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if el, ok := token.(xml.StartElement); ok && el.Name.Local == tag {
			if err = visit(el); err != nil {
				return err
			}
		}
	}
}

// Numeric time in column O has its unit in the cell style, e.g. 0.00" дн.".
// Keep plain numbers unlabelled. Never guess days for a custom format.
const unsupportedTimeUnit = "unsupported"

func (w *workbook) readTimeStyles(dec *xml.Decoder) error {
	var styles struct {
		Formats []struct {
			ID   uint32 `xml:"numFmtId,attr"`
			Code string `xml:"formatCode,attr"`
		} `xml:"numFmts>numFmt"`
		Cells []struct {
			Format uint32 `xml:"numFmtId,attr"`
		} `xml:"cellXfs>xf"`
	}
	if err := dec.Decode(&styles); err != nil {
		return err
	}
	units := map[uint32]string{}
	for _, format := range styles.Formats {
		code := strings.NewReplacer(`"`, "", `\`, "").Replace(format.Code)
		unit := strings.TrimLeft(normalized(code), " #0.,")
		switch unit {
		case "", "general":
			units[format.ID] = ""
		case "дн", "дн.", "дней", "день", "дня":
			units[format.ID] = "дн."
		case "ч", "ч.", "час", "часа", "часов":
			units[format.ID] = "ч."
		default:
			units[format.ID] = unsupportedTimeUnit
		}
	}
	for _, xf := range styles.Cells {
		unit, known := units[xf.Format]
		if !known && xf.Format > 4 {
			unit = unsupportedTimeUnit
		}
		w.paidUnits = append(w.paidUnits, unit)
	}
	return nil
}

func readWorkbook(data []byte, visit func(string, sheetRow) error) error {
	if len(data) > maxWorkbook {
		return badWorkbook
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(z.File) > 2048 {
		return badWorkbook
	}
	w := workbook{files: map[string]*zip.File{}, remaining: 256 << 20, textLeft: 32 << 20}
	for _, f := range z.File {
		if w.files[f.Name] != nil {
			return badWorkbook
		}
		w.files[f.Name] = f
	}
	if w.files["xl/styles.xml"] != nil && w.read("xl/styles.xml", w.readTimeStyles) != nil {
		return badWorkbook
	}
	if w.files["xl/sharedStrings.xml"] != nil {
		err = w.read("xl/sharedStrings.xml", func(dec *xml.Decoder) error {
			return elements(dec, "si", func(el xml.StartElement) error {
				var t cellText
				if len(w.shared) >= 500000 || dec.DecodeElement(&t, &el) != nil {
					return badWorkbook
				}
				w.shared = append(w.shared, t.value())
				return nil
			})
		})
		if err != nil {
			return err
		}
	}
	var rels struct {
		Links []struct {
			ID     string `xml:"Id,attr"`
			Target string `xml:"Target,attr"`
		} `xml:"Relationship"`
	}
	var book struct {
		Sheets []struct {
			ID    string `xml:"id,attr"`
			Name  string `xml:"name,attr"`
			State string `xml:"state,attr"`
		} `xml:"sheets>sheet"`
	}
	if w.read("xl/_rels/workbook.xml.rels", func(d *xml.Decoder) error { return d.Decode(&rels) }) != nil ||
		w.read("xl/workbook.xml", func(d *xml.Decoder) error { return d.Decode(&book) }) != nil || len(book.Sheets) > 256 {
		return badWorkbook
	}
	targets := map[string]string{}
	for _, rel := range rels.Links {
		file := strings.TrimPrefix(rel.Target, "/")
		if !strings.HasPrefix(file, "xl/") {
			file = path.Join("xl", file)
		}
		targets[rel.ID] = file
	}
	for _, sheet := range book.Sheets {
		if sheet.State != "" && sheet.State != "visible" {
			continue
		}
		name := targets[sheet.ID]
		if !strings.HasPrefix(name, "xl/worksheets/") || len(sheet.Name) > 256 {
			return badWorkbook
		}
		err = w.read(name, func(dec *xml.Decoder) error {
			return w.rows(dec, func(row sheetRow) error { return visit(sheet.Name, row) })
		})
		if err != nil {
			return err
		}
		if err = visit(sheet.Name, sheetRow{}); err != nil {
			return err
		}
	}
	return nil
}

func (w *workbook) rows(dec *xml.Decoder, visit func(sheetRow) error) error {
	var previous uint32
	return elements(dec, "row", func(el xml.StartElement) error {
		var raw struct {
			Number uint32 `xml:"r,attr"`
			Cells  []struct {
				Ref     string   `xml:"r,attr"`
				Style   uint32   `xml:"s,attr"`
				Type    string   `xml:"t,attr"`
				Formula *string  `xml:"f"`
				Value   string   `xml:"v"`
				Inline  cellText `xml:"is"`
			} `xml:"c"`
		}
		if dec.DecodeElement(&raw, &el) != nil || raw.Number <= previous || raw.Number > 1048576 {
			return badWorkbook
		}
		previous = raw.Number
		row := sheetRow{number: raw.Number, values: map[string]string{}}
		rowRef := strconv.FormatUint(uint64(raw.Number), 10)
		for _, c := range raw.Cells {
			if c.Formula != nil || c.Type == "e" {
				return badWorkbook
			}
			value := c.Value
			switch c.Type {
			case "s":
				idx, err := strconv.Atoi(value)
				if err != nil || idx < 0 || idx >= len(w.shared) {
					return badWorkbook
				}
				value = w.shared[idx]
			case "inlineStr":
				value = c.Inline.value()
			default:
				value = strings.Join(strings.Fields(value), " ")
			}
			if value == "" {
				continue
			}
			col := strings.TrimRight(c.Ref, "0123456789")
			if col == "" || len(col) > 3 || c.Ref[len(col):] != rowRef || row.values[col] != "" || len(value) > 4096 {
				return badWorkbook
			}
			if col == "O" && (c.Type == "n" || c.Type == "") {
				if int(c.Style) < len(w.paidUnits) {
					row.paidUnit = w.paidUnits[c.Style]
				} else if c.Style != 0 {
					return badWorkbook
				}
			}
			w.textLeft -= len(value)
			if w.textLeft < 0 {
				return badWorkbook
			}
			row.values[col] = value
		}
		if len(row.values) == 0 {
			return nil
		}
		return visit(row)
	})
}
