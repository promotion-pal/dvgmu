package service

import (
	"archive/zip"
	"bytes"
	"io"
	"os"
	"strings"
	"testing"
)

func TestResultDocumentName(t *testing.T) {
	for _, tc := range []struct{ title, want string }{
		{"Анатомия: контрольная", "Анатомия_ контрольная.docx"},
		{" ../Тест ", "_Тест.docx"},
		{"  ", "fallback.docx"},
	} {
		if got := resultDocumentName(tc.title, "fallback.docx"); got != tc.want {
			t.Errorf("%q: got %q, want %q", tc.title, got, tc.want)
		}
	}
}

func TestSessionTemplates(t *testing.T) {
	for _, name := range []string{"test_session_results_current.docx", "test_session_results.docx", "exam_session_statement.docx"} {
		t.Run(name, func(t *testing.T) {
			source, err := os.ReadFile("../../docs/" + name)
			if err != nil {
				t.Fatal(err)
			}
			z, err := zip.NewReader(bytes.NewReader(source), int64(len(source)))
			if err != nil {
				t.Fatal(err)
			}
			var document string
			for _, f := range z.File {
				if f.Name == "word/document.xml" {
					r, err := f.Open()
					if err != nil {
						t.Fatal(err)
					}
					b, err := io.ReadAll(r)
					r.Close()
					if err != nil {
						t.Fatal(err)
					}
					document = string(b)
				}
			}
			if document == "" {
				t.Fatal("missing document")
			}
			if name == "test_session_results_current.docx" && (strings.Contains(document, "Начальник сектора") || strings.Contains(document, "Декан факультета")) {
				t.Fatal("unexpected signatures")
			}
			fields := map[string]string{"discipline": "Анатомия", "faculty": "Лечебный", "course": "3 курс", "test_title": "Тест", "generated_at": "17.12.2026", "header_date": "17.12.2026", "statement_heading": "Ведомость"}
			data, err := renderDOCXWithTables(source, fields, map[string][][]string{"students": {{"101", "Иванов", "90%", "Отлично", "1"}}, "summary": {{"101", "90%", "5", "1", "0", "0", "0"}}})
			if err != nil || len(data) == 0 {
				t.Fatalf("render: %v", err)
			}
		})
	}
}
