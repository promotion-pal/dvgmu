package models

import (
	"fesmu/contract/mdm/enum"
	"fmt"
	"testing"
	"time"
)

func TestStudentParseRecordBookCode(t *testing.T) {
	s := &Student{RecordBook: "1023001"}

	facultyCode, admissionYear, err := s.ParseRecordBookCode()
	if err != nil {
		t.Fatalf("ParseRecordBookCode: %v", err)
	}
	if facultyCode != 10 {
		t.Fatalf("unexpected faculty code: %d", facultyCode)
	}
	if admissionYear != 2023 {
		t.Fatalf("unexpected admission year: %d", admissionYear)
	}
}

func TestStudentParseRecordBookCode_InvalidFormat(t *testing.T) {
	s := &Student{RecordBook: "abc"}
	if _, _, err := s.ParseRecordBookCode(); err == nil {
		t.Fatal("expected error for malformed record book")
	}
}

func TestStudentParseFaculty(t *testing.T) {
	cases := map[string]string{
		"1023001": "Лечебный ф.",
		"2023001": "Педиатрический ф.",
		"3023001": "Стоматологический ф.",
		"4023001": "Фармацевтический ф.",
		"7123001": "МГФ",
	}
	for recordBook, want := range cases {
		s := &Student{RecordBook: recordBook}
		got, err := s.ParseFaculty()
		if err != nil {
			t.Fatalf("ParseFaculty(%s): %v", recordBook, err)
		}
		if got != want {
			t.Fatalf("ParseFaculty(%s) = %q, want %q", recordBook, got, want)
		}
	}
}

func TestStudentParseCourse(t *testing.T) {
	admissionYear := time.Now().Year() - 2
	s := &Student{RecordBook: recordBookFor(10, admissionYear)}

	course, err := s.ParseCourse()
	if err != nil {
		t.Fatalf("ParseCourse: %v", err)
	}
	if course != 3 {
		t.Fatalf("unexpected course: %d", course)
	}
}

func TestStudentParseEducationForm(t *testing.T) {
	s := &Student{EducationForm: enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET}
	got, err := s.ParseEducationForm()
	if err != nil {
		t.Fatalf("ParseEducationForm: %v", err)
	}
	if got != "Бюджет" {
		t.Fatalf("unexpected education form label: %s", got)
	}
}

// recordBookFor собирает тестовый номер зачётки вида FFYYNNN.
func recordBookFor(facultyCode, admissionYear int) string {
	yearCode := admissionYear - 2000
	num := facultyCode*100000 + yearCode*1000 + 1
	return fmt.Sprintf("%07d", num)
}

func TestPortalStudentGroupCourse(t *testing.T) {
	for group, want := range map[string]int32{"20309": 3, "409": 4} {
		s := (&Student{RecordBook: "2024139", Group: group}).ToProto()
		if int32(s.GetCourse()) != want || s.GetFacultyCode() != 20 || s.GetAdmissionYear() != 2024 {
			t.Errorf("group %s: %v", group, s)
		}
	}
}

func TestStudentCoursePrefersGroup(t *testing.T) {
	book := recordBookFor(10, time.Now().Year()-1)
	for group, want := range map[string]int{
		" 10601 ": 6, "409": 4, "3А": 3, "10001": 2, "10701": 2, "DIR201": 2, "": 2,
	} {
		s := &Student{RecordBook: book, Group: group}
		if got, err := s.ParseCourse(); err != nil || got != want || int(s.ToProto().GetCourse()) != want {
			t.Errorf("group %q: course=%d, err=%v, want %d", group, got, err, want)
		}
	}
	s := &Student{Group: "10101", RecordBook: "invalid"}
	if got, err := s.ParseCourse(); err != nil || got != 1 {
		t.Errorf("valid group without record book: course=%d, err=%v", got, err)
	}
}

func TestStudentProgramLabels(t *testing.T) {
	for code := range enum.UserStudentFaculty_name {
		if code == 0 {
			continue
		}
		s := &Student{RecordBook: recordBookFor(int(code), 2026)}
		student := s.ToProto()
		if int32(student.FacultyCode) != code || student.Faculty == "" {
			t.Errorf("missing program %d: %v", code, student)
		}
	}
}
