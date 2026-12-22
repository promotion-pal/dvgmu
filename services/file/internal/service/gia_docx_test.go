package service

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"os"
	"strings"
	"testing"
)

func TestGiaStatementTemplate(t *testing.T) {
	source, err := os.ReadFile("../../docs/gia_statement.docx")
	if err != nil {
		t.Fatal(err)
	}
	output, err := renderDOCXWithTables(source, map[string]string{
		"gia_specialty": "Фармация", "gia_date": "28.12.2026",
	}, map[string][][]string{"students": {
		{"1", "501", "21009", "Иванов Иван", "94", "14.12.2026 — 86\n28.12.2026 — 94"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.NewReader(bytes.NewReader(output), int64(len(output)))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range archive.File {
		if file.Name != "word/document.xml" {
			continue
		}
		reader, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(reader)
		reader.Close()
		if err != nil {
			t.Fatal(err)
		}
		decoder := xml.NewDecoder(bytes.NewReader(data))
		for {
			if _, err := decoder.Token(); err == io.EOF {
				break
			} else if err != nil {
				t.Fatal(err)
			}
		}
		for _, required := range []string{"Фармация", "Иванов Иван", "История результатов", "14.12.2026", "28.12.2026", "<w:br/>", "Начальник отдела тестирования"} {
			if !strings.Contains(string(data), required) {
				t.Errorf("missing %q", required)
			}
		}
		for _, unwanted := range []string{"{{", "Захарова", "Декан факультета"} {
			if strings.Contains(string(data), unwanted) {
				t.Errorf("unexpected %q", unwanted)
			}
		}
		return
	}
	t.Fatal("document.xml missing")
}
