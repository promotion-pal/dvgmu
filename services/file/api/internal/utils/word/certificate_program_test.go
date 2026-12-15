package word

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"log/slog"
	"strings"
	"testing"

	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
)

func certificateText(t *testing.T, data []byte) string {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	f, err := z.Open("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	decoder := xml.NewDecoder(f)
	var text strings.Builder
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if v, ok := token.(xml.CharData); ok {
			text.Write(v)
		}
	}
	return text.String()
}

func TestCertificateProgramAndEnrollmentOrder(t *testing.T) {
	g := NewGenerator("../../../../docs", slog.Default())
	for _, tc := range []struct{ book, specialty, form, accusative string }{
		{"1126001", "30.05.01 Медицинская биохимия", "очной", "очную"},
		{"5526001", "37.05.01 Клиническая психология", "очной", "очную"},
		{"5626001", "39.03.02 Социальная работа", "очной", "очную"},
		{"5726001", "39.03.02 Социальная работа", "заочной", "заочную"},
		{"6026001", "33.02.01 Фармация", "очной", "очную"},
		{"6226001", "31.02.06 Стоматология профилактическая", "очной", "очную"},
		{"6426001", "31.02.05 Стоматология ортопедическая", "очной", "очную"},
		{"7126001", "34.03.02 Сестринское дело", "очно-заочной", "очно-заочную"},
		{"1026001", "31.05.01 Лечебное дело", "очной", "очную"},
	} {
		t.Run(tc.book, func(t *testing.T) {
			profile := &mdmentity.UserFull{
				User:    &mdmentity.User{LastName: "Тест", FirstName: "Имя"},
				Student: &mdmentity.Student{Group: "10301", RecordBook: tc.book, EducationForm: mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET},
			}
			application, err := g.ApplicationDormitoryStudent(profile, DormitoryApplicationParams{})
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(certificateText(t, application), "специальность "+tc.specialty) {
				t.Errorf("dormitory application missing specialty %q", tc.specialty)
			}
			for name, render := range map[string]func(*mdmentity.UserFull) ([]byte, error){"study": g.StudyCertificate, "enrollment": g.ApplicationCertificateEnrollment} {
				data, err := render(profile)
				if err != nil {
					t.Fatal(err)
				}
				text := certificateText(t, data)
				if !strings.Contains(text, tc.specialty) || !strings.Contains(text, "по"+tc.form+" форме обучения") || !strings.Contains(text, "студентов 3 курса") {
					t.Errorf("%s: wrong specialty, form or group-derived course", name)
				}
				if !strings.Contains(text, "Приказ №от«»о зачислении") {
					t.Errorf("%s: expected blank enrollment order", name)
				}
				if name == "enrollment" && !strings.Contains(text, "на "+tc.accusative+" форму обучения") {
					t.Error("wrong enrollment form")
				}
				if tc.book == "1026001" && (!strings.Contains(text, "01.09.2026") || !strings.Contains(text, "30.06.2032")) {
					t.Error("medical study dates lost")
				}
			}
		})
	}
}
