package service

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var placeholder = regexp.MustCompile(`\{\{\s*([A-Za-z0-9_]+)\s*\}\}`)
var repeatableRow = regexp.MustCompile(`(?s)<w:tr\b[^>]*>.*?</w:tr>`)
var repeatRowsMarker = regexp.MustCompile(`\{\{\s*repeat_([A-Za-z0-9_]+)\s*\}\}`)

func renderDOCX(template []byte, values map[string]string) ([]byte, error) {
	return renderDOCXWithTables(template, values, nil)
}

func renderDOCXWithTables(template []byte, values map[string]string, tables map[string][][]string) ([]byte, error) {
	r, err := zip.NewReader(bytes.NewReader(template), int64(len(template)))
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	w := zip.NewWriter(&out)
	missing := map[string]bool{}
	foundRows := make(map[string]bool)
	for _, f := range r.File {
		rc, e := f.Open()
		if e != nil {
			return nil, e
		}
		data, e := io.ReadAll(rc)
		rc.Close()
		if e != nil {
			return nil, e
		}
		if strings.HasPrefix(f.Name, "word/") && strings.HasSuffix(f.Name, ".xml") {
			data = repeatableRow.ReplaceAllFunc(data, func(prototype []byte) []byte {
				marker := repeatRowsMarker.FindSubmatch(prototype)
				if marker == nil {
					return prototype
				}
				section := string(marker[1])
				foundRows[section] = true
				var expanded strings.Builder
				for _, cells := range tables[section] {
					row := repeatRowsMarker.ReplaceAllString(string(prototype), "")
					for i := 1; i <= 16; i++ {
						value := ""
						if i <= len(cells) {
							value = cells[i-1]
						}
						var escaped strings.Builder
						for lineIndex, line := range strings.Split(value, "\n") {
							if lineIndex > 0 {
								escaped.WriteString(`</w:t><w:br/><w:t xml:space="preserve">`)
							}
							var text bytes.Buffer
							_ = xml.EscapeText(&text, []byte(line))
							escaped.WriteString(text.String())
						}
						row = strings.ReplaceAll(row, fmt.Sprintf("{{cell_%d}}", i), escaped.String())
					}
					expanded.WriteString(row)
				}
				return []byte(expanded.String())
			})
			data = placeholder.ReplaceAllFunc(data, func(match []byte) []byte {
				key := string(placeholder.FindSubmatch(match)[1])
				value, ok := values[key]
				if !ok {
					missing[key] = true
					return match
				}
				var escaped bytes.Buffer
				_ = xml.EscapeText(&escaped, []byte(value))
				return escaped.Bytes()
			})
		}
		entry, e := w.Create(f.Name)
		if e != nil {
			return nil, e
		}
		if _, e = entry.Write(data); e != nil {
			return nil, e
		}
	}
	if err = w.Close(); err != nil {
		return nil, err
	}
	for section := range tables {
		if !foundRows[section] {
			return nil, fmt.Errorf("document template has no repeatable row for section %q", section)
		}
	}
	if len(missing) > 0 {
		keys := make([]string, 0, len(missing))
		for k := range missing {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		return nil, fmt.Errorf("unknown document template fields: %s", strings.Join(keys, ", "))
	}
	return out.Bytes(), nil
}

func templateName(kind int32) (string, string, error) {
	switch kind {
	case 1:
		return "study_certificate.docx", "Справка_об_обучении.docx", nil
	case 2:
		return "application_certificate_enrollment.docx", "Заявление_о_справке_об_обучении.docx", nil
	case 3:
		return "test_questions_answers.docx", "Тест_с_правильными_ответами.docx", nil
	case 4:
		return "test_session_results.docx", "Ведомость_результатов_тестирования.docx", nil
	case 5:
		return "exam_session_statement.docx", "Экзаменационная_ведомость.docx", nil
	default:
		return "", "", fmt.Errorf("unsupported document type: %d", kind)
	}
}

func safeName(name string) string { return filepath.Base(name) }

// resultDocumentName keeps the test title as the visible download name.
func resultDocumentName(title, fallback string) string {
	title = strings.TrimSpace(title)
	title = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		return r
	}, title)
	title = strings.Trim(title, " .")
	if title == "" {
		return fallback
	}
	for len([]byte(title)) > 220 {
		runes := []rune(title)
		title = string(runes[:len(runes)-1])
	}
	return title + ".docx"
}
