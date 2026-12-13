package manualimport

import (
	"archive/zip"
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const spreadsheetNS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"

func TestParseSubjectMap(t *testing.T) {
	headings := rowXML(1, "Учебный план", "", "Факультет", "Кафедра", "Дисциплина", "Специальность", "Блок") +
		rowXML(5, "НомерСтроки", "1", "2", "3", "4", "5", "6")
	item := []string{"1", "310501-1-2026.plx", "Лечебный факультет", "11-ЛОР", "Оториноларингология", "31.05.01 Лечебное дело", "Б1.О.27"}
	book := func(rows string) []byte {
		return packWorkbook(t, []string{"Дисциплины"}, []string{sheetXML(headings + rows)})
	}
	rows, err := ParseSubjectMap(book(rowXML(6, item...)))
	if err != nil || len(rows) != 1 {
		t.Fatalf("ParseSubjectMap = %#v, %v", rows, err)
	}
	got := rows[0]
	if got.Source != "Дисциплины!E6" || got.Plan != item[1] || got.DepartmentCode != "11" ||
		got.Department != item[3] || got.Name != item[4] || got.Code != item[6] {
		t.Fatalf("unexpected discipline: %#v", got)
	}
	t.Run("broken source row", func(t *testing.T) {
		bad := slices.Clone(item)
		bad[5] = "31.05.02 Педиатрия"
		if _, err := ParseSubjectMap(book(rowXML(6, bad...))); err == nil || !strings.Contains(err.Error(), "F6") {
			t.Fatalf("expected F6 validation error, got %v", err)
		}
	})
	t.Run("duplicate within the source plan", func(t *testing.T) {
		if _, err := ParseSubjectMap(book(rowXML(6, item...) + rowXML(7, item...))); err == nil || !strings.Contains(err.Error(), "G7") {
			t.Fatalf("expected a duplicate, got %v", err)
		}
	})
	t.Run("formula is not catalog data", func(t *testing.T) {
		source := strings.Replace(rowXML(6, item...), `<is><t>Оториноларингология</t></is>`, `<f>1</f><v>1</v>`, 1)
		if _, err := ParseSubjectMap(book(source)); err == nil || !strings.Contains(err.Error(), "E6") {
			t.Fatalf("expected a formula to be rejected, got %v", err)
		}
	})
}

func TestParseRoomScreen(t *testing.T) {
	names := []string{"корпус 1", "корпус 2 (УНИ-СТОМ)", "Лекц. залы и межкаф. ауд.", "Клинические базы", "Комп. классы"}
	departmentRoom := func(capacity string, extraMerges ...string) string {
		return sheetXML(
			rowXML(1, "Название кафедры", "", "Кафедра химии")+
				rowXML(3, "№ ауд.", "", "201", "202")+
				rowXML(4, "Вместимость", "", capacity, "16 чел."), append([]string{"C1:D2"}, extraMerges...)...)
	}
	sheets := []string{
		departmentRoom("14 чел."),
		departmentRoom("15–20 чел."),
		sheetXML(rowXML(1, "", "", "ЭКРАН ЭКСПЛУАТАЦИИ ЛЕКЦИОННЫХ ЗАЛОВ И АУДИТОРИЙ текущего семестра")+
			rowXML(2, "", "", "1 корпус\nул. Примерная, 1")+
			rowXML(3, "День недели", "Время", "ЗАЛ №1\n(160 чел.)", "Ауд. № 203 (20 чел.)"), "C2:D2"),
		sheetXML(rowXML(1, "Клиническая база", "", "Краевая больница\nул. Примерная, 9") +
			rowXML(2, "Кафедра", "", "Кафедра химии") +
			rowXML(3, "Отделение/корпус/№ аудитории", "", "3 этаж, учебная комната")),
		sheetXML(rowXML(1, "", "", "Компьютерные классы") +
			rowXML(3, "", "", "1 корпус") +
			rowXML(4, "№ ауд.", "", "201") +
			rowXML(5, "Вместимость")),
	}
	rows, err := ParseRoomScreen(packWorkbook(t, names, sheets))
	if err != nil || len(rows) != 8 {
		t.Fatalf("ParseRoomScreen = %#v, %v", rows, err)
	}
	if rows[0].Kind != "lecture" || rows[0].Number != "" || rows[0].Capacity == nil || *rows[0].Capacity != 160 ||
		rows[1].Number != "203" || rows[1].Site != "Корпус №1" || rows[1].Kind != "shared" {
		t.Fatalf("lecture headings: %#v", rows[:2])
	}
	if rows[2].Number != "201" || rows[2].Site != "Корпус №1" || rows[2].Address != "ул. Примерная, 1" ||
		rows[3].Department != "Кафедра химии" || rows[4].Number != "201" || rows[4].Site != "Корпус №2" || rows[4].Capacity != nil ||
		!rows[6].Clinical || rows[6].Address != "ул. Примерная, 9" || rows[7].Kind != "computer" {
		t.Fatalf("room headings: %#v", rows[2:])
	}
	t.Run("invalid capacity", func(t *testing.T) {
		bad := slices.Clone(sheets)
		bad[0] = departmentRoom("семеро")
		if _, err := ParseRoomScreen(packWorkbook(t, names, bad)); err == nil || !strings.Contains(err.Error(), "C4") {
			t.Fatalf("expected a capacity error, got %v", err)
		}
	})
	t.Run("ambiguous headers", func(t *testing.T) {
		bad := slices.Clone(sheets)
		bad[0] = departmentRoom("14 чел.", "D1:E2")
		if _, err := ParseRoomScreen(packWorkbook(t, names, bad)); err == nil || !strings.Contains(err.Error(), "D1") {
			t.Fatalf("expected overlapping header error, got %v", err)
		}
	})
	t.Run("schedule grid merges are not used", func(t *testing.T) {
		variant := slices.Clone(sheets)
		variant[0] = departmentRoom("14 чел.", "C5:C7", "C6:C8")
		if actual, err := ParseRoomScreen(packWorkbook(t, names, variant)); err != nil || len(actual) != len(rows) {
			t.Fatalf("merges below header should be ignored: %d rows, %v", len(actual), err)
		}
	})
	if _, err := ParseSubjectMap(packWorkbook(t, names, sheets)); err == nil {
		t.Fatal("room workbook accepted as a subject map")
	}
	if _, err := ParseRoomScreen(packWorkbook(t, names[:1], sheets[:1])); err == nil {
		t.Fatal("incomplete room workbook accepted")
	}
}

func TestRejectMalformedWorkbook(t *testing.T) {
	withPart := func(name, content string) []byte {
		files := workbookParts([]string{"Лист"}, []string{sheetXML("")})
		files[name] = content
		return zipWorkbook(t, files)
	}
	for _, invalid := range [][]byte{
		[]byte("table.xlsx"), []byte("PK\x03\x04broken"),
		withPart("../outside", "blocked"),
		withPart("xl/huge.xml", strings.Repeat("x", maxZipPart+1)),
	} {
		if _, err := openWorkbook(invalid); err == nil {
			t.Fatal("malformed file accepted")
		}
	}
}

func TestOriginalXLSXFiles(t *testing.T) {
	directory := os.Getenv("SCHEDULA_IMPORT_FIXTURES")
	if directory == "" {
		t.Skip("SCHEDULA_IMPORT_FIXTURES is not set")
	}
	files, err := filepath.Glob(filepath.Join(directory, "*.xlsx"))
	if err != nil {
		t.Fatal(err)
	}
	var checked int
	for _, file := range files {
		name := filepath.Base(file)
		if !strings.HasPrefix(name, "Карта дисциплин") && !strings.HasPrefix(name, "ЭКРАН") {
			continue
		}
		t.Run(name, func(t *testing.T) {
			data, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			if strings.HasPrefix(name, "ЭКРАН") {
				rooms, err := ParseRoomScreen(data)
				if err != nil {
					t.Fatal(err)
				}
				corpuses := make(map[string]bool)
				for _, room := range rooms {
					if room.Number == "201" {
						corpuses[room.Site] = true
					}
				}
				if len(rooms) < 150 || !corpuses["Корпус №2"] || !corpuses["Корпус №3"] {
					t.Fatalf("rooms: %d, expected separate rooms №201", len(rooms))
				}
				t.Logf("%d source room columns", len(rooms))
				return
			}
			subjects, err := ParseSubjectMap(data)
			if err != nil {
				t.Fatal(err)
			}
			if len(subjects) != 936 {
				t.Fatalf("subjects: %d, want 936", len(subjects))
			}
		})
		checked++
	}
	if checked != 2 {
		t.Fatalf("checked %d XLSX files, want two", checked)
	}
}

func packWorkbook(t *testing.T, names, sheets []string) []byte {
	t.Helper()
	return zipWorkbook(t, workbookParts(names, sheets))
}

func workbookParts(names, sheets []string) map[string]string {
	files := map[string]string{
		"[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
	}
	var workbook, relationships strings.Builder
	fmt.Fprintf(&workbook, `<workbook xmlns="%s" xmlns:r="%s"><sheets>`, spreadsheetNS, strings.TrimSuffix(relationshipNS, "/"))
	relationships.WriteString(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`)
	for i, name := range names {
		target := fmt.Sprintf("worksheets/sheet%d.xml", i+1)
		fmt.Fprintf(&workbook, `<sheet name="%s" r:id="rId%d"/>`, name, i+1)
		fmt.Fprintf(&relationships, `<Relationship Id="rId%d" Type="%s" Target="%s"/>`, i+1, relationshipNS+"worksheet", target)
		files["xl/"+target] = sheets[i]
	}
	files["xl/workbook.xml"] = workbook.String() + "</sheets></workbook>"
	files["xl/_rels/workbook.xml.rels"] = relationships.String() + "</Relationships>"
	return files
}

func zipWorkbook(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var out bytes.Buffer
	writer := zip.NewWriter(&out)
	for name, content := range files {
		part, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = part.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func sheetXML(rows string, merge ...string) string {
	var merges strings.Builder
	merges.WriteString("<mergeCells>")
	for _, ref := range merge {
		fmt.Fprintf(&merges, `<mergeCell ref="%s"/>`, ref)
	}
	merges.WriteString("</mergeCells>")
	return fmt.Sprintf(`<worksheet xmlns="%s"><sheetData>%s</sheetData>%s</worksheet>`, spreadsheetNS, rows, merges.String())
}

func rowXML(row int, values ...string) string {
	var out strings.Builder
	fmt.Fprintf(&out, `<row r="%d">`, row)
	for i, value := range values {
		if value != "" {
			fmt.Fprintf(&out, `<c r="%s%d" t="inlineStr"><is><t>%s</t></is></c>`, columnName(i+1), row, value)
		}
	}
	out.WriteString("</row>")
	return out.String()
}
