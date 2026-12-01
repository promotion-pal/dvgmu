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

func renderDOCX(template []byte, values map[string]string) ([]byte, error) {
	r, err := zip.NewReader(bytes.NewReader(template), int64(len(template)))
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	w := zip.NewWriter(&out)
	missing := map[string]bool{}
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
			data = placeholder.ReplaceAllFunc(data, func(match []byte) []byte {
				key := string(placeholder.FindSubmatch(match)[1])
				value, ok := values[key]
				if !ok {
					missing[key] = true
					return match
				}
				var b bytes.Buffer
				_ = xml.EscapeText(&b, []byte(value))
				return b.Bytes()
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
	default:
		return "", "", fmt.Errorf("unsupported document type: %d", kind)
	}
}

func safeName(name string) string { return filepath.Base(name) }
