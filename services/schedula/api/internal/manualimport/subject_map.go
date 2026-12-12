package manualimport

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

type SubjectRow struct {
	Source         string
	Plan           string
	Code           string
	Name           string
	Department     string
	DepartmentCode string
	Faculty        string
	Program        string
}

var (
	planFilename = regexp.MustCompile(`(?i)^([0-9]{6})-[1-6]-[0-9]{4}(?:[ -][^/\\:]+)?\.plx$`)
	programName  = regexp.MustCompile(`^([0-9]{2}\.[0-9]{2}\.[0-9]{2})\s+\S`)
	deptLabel    = regexp.MustCompile(`^([0-9]+)\s*[-–—]\s*\S`)
	subjectCode  = regexp.MustCompile(`^[\pL\pN][\pL\pN._/-]*(?:\([\pL\pN]+\))?$`)
	subjectTotal = regexp.MustCompile(`(?i)^всего:\s*[0-9]+\s+дисциплин(?:а|ы)?$`)
)

func ParseSubjectMap(data []byte) ([]SubjectRow, error) {
	w, err := openWorkbook(data)
	if err != nil {
		return nil, err
	}
	if len(w.sheets) != 1 {
		return nil, fmt.Errorf("ожидается карта дисциплин с одним видимым листом")
	}
	s, err := w.loadSheet(w.sheets[0], maxSheetRows, 7, 5)
	if err != nil {
		return nil, err
	}
	for col, heading := range []string{"Учебный план", "", "Факультет", "Кафедра", "Дисциплина", "Специальность", "Блок"} {
		if heading == "" {
			continue
		}
		if err := w.requireHeading(s, 1, col+1, heading); err != nil {
			return nil, err
		}
	}
	if err := w.requireHeading(s, 5, 1, "НомерСтроки"); err != nil {
		return nil, err
	}
	for col := 2; col <= 7; col++ {
		value, err := w.value(s, 5, col, true)
		if err != nil || value != strconv.Itoa(col-1) {
			return nil, fmt.Errorf("%s: нарушена нумерация столбцов карты дисциплин", s.source(5, col))
		}
	}

	rows := make([]SubjectRow, 0)
	seen := make(map[[2]string]string)
	ended := false
	for row := 6; row <= s.last; row++ {
		if w.subjectFooter(s, row) {
			if ended {
				return nil, fmt.Errorf("%s: повтор итоговой строки", s.source(row, 5))
			}
			ended = true
			continue
		}
		var values [7]string
		empty := true
		for i := range values {
			values[i], err = w.value(s, row, i+1, i == 0)
			if err != nil {
				return nil, err
			}
			empty = empty && values[i] == ""
		}
		if empty {
			continue
		}
		if ended {
			return nil, fmt.Errorf("%s: данные расположены после итоговой строки", s.source(row, 1))
		}
		num, numErr := strconv.Atoi(values[0])
		if numErr != nil || num < 1 {
			return nil, fmt.Errorf("%s: укажите положительный номер строки", s.source(row, 1))
		}
		plan := planFilename.FindStringSubmatch(values[1])
		program := programName.FindStringSubmatch(values[5])
		department := deptLabel.FindStringSubmatch(values[3])
		if plan == nil {
			return nil, fmt.Errorf("%s: ожидается имя учебного плана .plx", s.source(row, 2))
		}
		if department == nil {
			return nil, fmt.Errorf("%s: ожидается обозначение кафедры с её кодом", s.source(row, 4))
		}
		if program == nil || strings.ReplaceAll(program[1], ".", "") != plan[1] {
			return nil, fmt.Errorf("%s: шифр специальности не совпадает с учебным планом", s.source(row, 6))
		}
		if values[2] == "" || values[4] == "" || len(values[6]) > 128 || !subjectCode.MatchString(values[6]) {
			return nil, fmt.Errorf("%s: укажите факультет, название и корректный код дисциплины", s.source(row, 3))
		}
		key := [2]string{strings.ToLower(values[1]), strings.ToLower(values[6])}
		if first := seen[key]; first != "" {
			return nil, fmt.Errorf("%s: код дисциплины повторяется в том же плане (%s)", s.source(row, 7), first)
		}
		seen[key] = s.source(row, 7)
		rows = append(rows, SubjectRow{
			Source: s.source(row, 5), Plan: values[1], Faculty: values[2], Department: values[3],
			DepartmentCode: department[1], Name: values[4], Program: values[5], Code: values[6],
		})
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("в карте дисциплин нет строк")
	}
	return rows, nil
}

func (w *workbook) subjectFooter(s *sheetData, row int) bool {
	for _, col := range []int{1, 2, 3, 4, 6, 7} {
		value, err := w.value(s, row, col, true)
		if err != nil || value != "" {
			return false
		}
	}
	c := s.cells[cellPos{row, 5}]
	if c.Formula != nil {
		return c.Type == "str" && subjectTotal.MatchString(strings.TrimSpace(c.Value))
	}
	value, _ := w.value(s, row, 5, false)
	return subjectTotal.MatchString(value)
}

func (w *workbook) requireHeading(s *sheetData, row, col int, expected ...string) error {
	value, err := w.value(s, row, col, false)
	if err != nil {
		return err
	}
	for _, text := range expected {
		if strings.EqualFold(value, text) {
			return nil
		}
	}
	return fmt.Errorf("%s: ожидался заголовок «%s»", s.source(row, col), expected[0])
}
