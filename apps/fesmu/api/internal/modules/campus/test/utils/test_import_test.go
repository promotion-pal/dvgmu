package utils

import (
	"archive/zip"
	"bytes"
	"errors"
	"strings"
	"testing"
)

func TestStripQuestionNumbering(t *testing.T) {
	for input, want := range map[string]string{
		"1.Текст":          "Текст",
		"0.9% NaCl":        "0.9% NaCl",
		"5-HT":             "5-HT",
		"1:1000":           "1:1000",
		"1. 0.9% NaCl":     "0.9% NaCl",
		"2)5-HT":           "5-HT",
		"Вопрос 3: 1:1000": "1:1000",
	} {
		if got := StripQuestionNumbering(input); got != want || StripQuestionNumbering(got) != want {
			t.Errorf("%q: got %q, want %q", input, got, want)
		}
	}
}

func TestTXTQuestionNumbers(t *testing.T) {
	data := "1. Раствор\n0.9% NaCl\n10 мл\n@Да\n#Нет\n2)5-HT\n@Да\n#Нет\n3 1:1000\n@Да\n#Нет"
	got, warnings, err := ParseTestDocument("test.txt", []byte(data))
	if err != nil || len(warnings) != 0 || len(got) != 3 || got[0].Prompt != "Раствор\n0.9% NaCl\n10 мл" || got[1].Prompt != "5-HT" || got[2].Prompt != "1:1000" {
		t.Fatalf("questions %v, warnings %v, err %v", got, warnings, err)
	}
}

func imageDocument(t *testing.T, body string, size int) []byte {
	t.Helper()
	var data bytes.Buffer
	w := zip.NewWriter(&data)
	for name, content := range map[string]string{
		"word/document.xml":            "<document>" + body + "</document>",
		"word/_rels/document.xml.rels": `<Relationships><Relationship Id="rId1" Target="media/image.png"/></Relationships>`,
		"word/media/image.png":         strings.Repeat("x", size),
	} {
		file, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestDOCXRepeatedImages(t *testing.T) {
	const image = `<p><blip embed="rId1"/></p>`
	const question = "<p><t>1. 5-HT</t></p><p><t>@Да</t></p><p><t>Нет</t></p>"
	for _, tc := range []struct{ count, size int }{
		{maxImportedImages + 1, 1},
		{maxImportedImagesBytes/maxImportedImageBytes + 1, maxImportedImageBytes},
	} {
		doc := imageDocument(t, question+strings.Repeat(image, tc.count), tc.size)
		if _, _, err := ParseTestDocument("test.docx", doc); !errors.Is(err, ErrInvalidImport) {
			t.Errorf("%d images of %d bytes: %v", tc.count, tc.size, err)
		}
	}
	doc := imageDocument(t, image+"<p/>"+question+image+image, 1)
	got, _, err := ParseTestDocument("test.docx", doc)
	if err != nil || len(got) != 1 || got[0].Prompt != "5-HT" || len(got[0].Images) != 2 {
		t.Fatalf("questions %v, err %v", got, err)
	}
}
