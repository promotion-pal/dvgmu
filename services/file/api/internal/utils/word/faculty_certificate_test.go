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

func TestCertificateFacultyAndFields(t *testing.T) {
	g := NewGenerator("../../../../docs", slog.Default())
	for book, signature := range map[string]string{
		"4026001": "Декан факультета фармации и биомедицины",
		"1126001": "Декан факультета фармации и биомедицины",
		"5526001": "Декан медико-гуманитарного факультета",
		"6226001": "Медико-фармацевтический колледж",
		"2026001": "Декан педиатрического факультета",
	} {
		profile := &mdmentity.UserFull{
			User:    &mdmentity.User{LastName: "Тест", FirstName: "Имя"},
			Student: &mdmentity.Student{Group: "101", RecordBook: book, Course: 1, EducationForm: mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET},
		}
		for name, render := range map[string]func(*mdmentity.UserFull) ([]byte, error){
			"study":      g.StudyCertificate,
			"enrollment": g.ApplicationCertificateEnrollment,
			"dormitory": func(p *mdmentity.UserFull) ([]byte, error) {
				return g.ApplicationDormitoryStudent(p, DormitoryApplicationParams{})
			},
		} {
			t.Run(name+"/"+book, func(t *testing.T) {
				content, err := render(profile)
				if err != nil {
					t.Fatal(err)
				}
				z, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
				if err != nil {
					t.Fatal(err)
				}
				f, err := z.Open("word/document.xml")
				if err != nil {
					t.Fatal(err)
				}
				defer f.Close()
				data, err := io.ReadAll(f)
				if err != nil {
					t.Fatal(err)
				}
				if err := xml.Unmarshal(data, &struct{}{}); err != nil {
					t.Fatal(err)
				}
				body := string(data)
				want := signature
				if name == "dormitory" {
					want = strings.Replace(signature, "Декан ", "декану ", 1)
					if book == "6226001" {
						want = "Медико-фармацевтическому колледжу"
					}
				}
				if !strings.Contains(body, want) || strings.Contains(body, "{{") || strings.Contains(body, "}}") {
					t.Fatalf("expected %q and no unfilled fields", want)
				}
				if name == "enrollment" && !strings.Contains(body, "получает/не получает") {
					t.Fatal("scholarship field not filled")
				}
			})
		}
	}
}
