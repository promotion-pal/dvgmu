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

func TestPreExamStatementTemplate(t *testing.T) {
	source, err := os.ReadFile("../../docs/pre_exam_statement.docx")
	if err != nil {
		t.Fatal(err)
	}
	rendered, err := renderDOCXWithTables(source, map[string]string{
		"statement_heading": "Ведомость тестирования за 3 семестр по специальности (11) Медицинская биохимия (очная форма обучения) - высшее образование",
		"variant_title":     "26/27 Информатика 01",
	}, map[string][][]string{
		"students": {{"11201", "ИВАНОВ ИВАН ИВАНОВИЧ", "86%", "Хорошо", "1"}, {"11200", "ПЕТРОВ ПЁТР ПЕТРОВИЧ", "69%", "Неудовл.", "2"}},
		"summary":  {{"11201", "86%", "4", "0(0%)", "1(100%)", "0(0%)", "0(0%)"}, {"По варианту", "77,5%", "3", "0(0%)", "1(50%)", "0(0%)", "1(50%)"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(rendered), int64(len(rendered)))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range z.File {
		if f.Name != "word/document.xml" {
			continue
		}
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		for _, required := range []string{"ИВАНОВ ИВАН ИВАНОВИЧ", "ПЕТРОВ ПЁТР ПЕТРОВИЧ", "По варианту", "Декан факультета"} {
			if !strings.Contains(string(data), required) {
				t.Errorf("missing %q", required)
			}
		}
		for _, unwanted := range []string{"{{", "МАРТЮХИН", "АБАСОВА"} {
			if strings.Contains(string(data), unwanted) {
				t.Errorf("unexpected %q", unwanted)
			}
		}
		return
	}
	t.Fatal("missing document.xml")
}
